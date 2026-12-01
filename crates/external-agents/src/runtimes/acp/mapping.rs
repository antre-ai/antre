//! Maps ACP session updates onto Antre's tool names, plans and history turns,
//! so an ACP agent's calls render with the same cards as Antre's own tools.

use std::path::PathBuf;

use {
    agent_client_protocol::v1::schema as acp,
    serde_json::{Value, json},
};

use crate::types::{ContextTurn, PlanEntry, PlanEntryStatus};

/// What is known about a tool call so far; ACP sends it in pieces.
#[derive(Debug, Clone, Default)]
pub(super) struct ToolTrack {
    pub title: String,
    pub kind: acp::ToolKind,
    pub raw_input: Option<Value>,
    pub raw_output: Option<Value>,
    pub locations: Vec<PathBuf>,
    pub content: Vec<acp::ToolCallContent>,
}

impl ToolTrack {
    pub fn from_call(call: &acp::ToolCall) -> Self {
        Self {
            title: call.title.clone(),
            kind: call.kind,
            raw_input: call.raw_input.clone(),
            raw_output: call.raw_output.clone(),
            locations: call.locations.iter().map(|loc| loc.path.clone()).collect(),
            content: call.content.clone(),
        }
    }

    pub fn apply(&mut self, fields: &acp::ToolCallUpdateFields) {
        if let Some(title) = &fields.title {
            self.title.clone_from(title);
        }
        if let Some(kind) = fields.kind {
            self.kind = kind;
        }
        if let Some(raw_input) = &fields.raw_input {
            self.raw_input = Some(raw_input.clone());
        }
        if let Some(raw_output) = &fields.raw_output {
            self.raw_output = Some(raw_output.clone());
        }
        if let Some(locations) = &fields.locations {
            self.locations = locations.iter().map(|loc| loc.path.clone()).collect();
        }
        if let Some(content) = &fields.content {
            self.content.clone_from(content);
        }
    }

    fn diffs(&self) -> impl Iterator<Item = &acp::Diff> {
        self.content.iter().filter_map(|item| match item {
            acp::ToolCallContent::Diff(diff) => Some(diff),
            _ => None,
        })
    }

    fn text(&self, terminal_output: &dyn Fn(&str) -> Option<String>) -> String {
        self.content
            .iter()
            .filter_map(|item| match item {
                acp::ToolCallContent::Content(content) => block_text(&content.content),
                acp::ToolCallContent::Terminal(terminal) => {
                    terminal_output(&terminal.terminal_id.to_string())
                },
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn input_str(&self, keys: &[&str]) -> Option<String> {
        let input = self.raw_input.as_ref()?;
        keys.iter()
            .find_map(|key| input.get(*key).and_then(Value::as_str))
            .map(str::to_string)
    }

    fn first_path(&self) -> Option<String> {
        self.diffs()
            .next()
            .map(|diff| diff.path.display().to_string())
            .or_else(|| {
                self.locations
                    .first()
                    .map(|path| path.display().to_string())
            })
            .or_else(|| self.input_str(&["file_path", "path", "abs_path"]))
    }

    /// Antre tool name and arguments for this call.
    pub fn antre_call(&self) -> (String, Value) {
        match self.kind {
            acp::ToolKind::Edit | acp::ToolKind::Delete | acp::ToolKind::Move => self.edit_call(),
            acp::ToolKind::Read => (
                "Read".into(),
                json!({ "file_path": self.first_path().unwrap_or_else(|| self.title.clone()) }),
            ),
            acp::ToolKind::Execute => (
                "exec".into(),
                json!({ "command": self.input_str(&["command", "cmd"]).unwrap_or_else(|| self.title.clone()) }),
            ),
            acp::ToolKind::Search => (
                "Grep".into(),
                json!({ "pattern": self.input_str(&["pattern", "query"]).unwrap_or_else(|| self.title.clone()) }),
            ),
            acp::ToolKind::Fetch => (
                "web_fetch".into(),
                json!({ "url": self.input_str(&["url"]).unwrap_or_else(|| self.title.clone()) }),
            ),
            _ => (
                self.title.clone(),
                self.raw_input.clone().unwrap_or_else(|| json!({})),
            ),
        }
    }

    fn edit_call(&self) -> (String, Value) {
        let diffs = self.diffs().collect::<Vec<_>>();
        match diffs.as_slice() {
            [] => (
                "Edit".into(),
                json!({ "file_path": self.first_path().unwrap_or_else(|| self.title.clone()) }),
            ),
            [diff] if diff.old_text.is_none() => (
                "Write".into(),
                json!({
                    "file_path": diff.path.display().to_string(),
                    "content": diff.new_text,
                }),
            ),
            [diff] => (
                "Edit".into(),
                json!({
                    "file_path": diff.path.display().to_string(),
                    "old_string": diff.old_text,
                    "new_string": diff.new_text,
                }),
            ),
            [first, ..] => (
                "MultiEdit".into(),
                json!({
                    "file_path": first.path.display().to_string(),
                    "edits": diffs
                        .iter()
                        .map(|diff| json!({
                            "old_string": diff.old_text.clone().unwrap_or_default(),
                            "new_string": diff.new_text,
                        }))
                        .collect::<Vec<_>>(),
                }),
            ),
        }
    }

    /// Result in the shape the matching Antre card reads.
    pub fn antre_result(&self, terminal_output: &dyn Fn(&str) -> Option<String>) -> Value {
        let text = self.text(terminal_output);
        match self.kind {
            acp::ToolKind::Execute => {
                let exit_code = self
                    .raw_output
                    .as_ref()
                    .and_then(|output| output.get("exit_code").or_else(|| output.get("exitCode")))
                    .and_then(Value::as_i64);
                json!({ "stdout": text, "exit_code": exit_code })
            },
            acp::ToolKind::Read => json!({ "content": text }),
            _ if text.is_empty() => self.raw_output.clone().unwrap_or_else(|| json!({})),
            _ => json!({ "stdout": text }),
        }
    }

    /// What the user is asked to approve.
    pub fn approval_description(&self) -> String {
        let (name, args) = self.antre_call();
        let target = match name.as_str() {
            "exec" => args.get("command").and_then(Value::as_str),
            "web_fetch" => args.get("url").and_then(Value::as_str),
            "Grep" => args.get("pattern").and_then(Value::as_str),
            _ => args.get("file_path").and_then(Value::as_str),
        };
        match target {
            Some(target) if target != self.title => format!("{}: {target}", self.title),
            _ => self.title.clone(),
        }
    }
}

pub(super) fn block_text(block: &acp::ContentBlock) -> Option<String> {
    match block {
        acp::ContentBlock::Text(content) => Some(content.text.clone()),
        acp::ContentBlock::ResourceLink(resource) => Some(resource.uri.to_string()),
        _ => None,
    }
}

pub(super) fn plan_entries(plan: &acp::Plan) -> Vec<PlanEntry> {
    plan.entries
        .iter()
        .map(|entry| PlanEntry {
            content: entry.content.clone(),
            status: match entry.status {
                acp::PlanEntryStatus::InProgress => PlanEntryStatus::InProgress,
                acp::PlanEntryStatus::Completed => PlanEntryStatus::Completed,
                _ => PlanEntryStatus::Pending,
            },
        })
        .collect()
}

/// Appends a replayed message chunk, merging it into the previous turn when
/// the same side is still speaking.
pub(super) fn push_replayed_chunk(turns: &mut Vec<ContextTurn>, role: &str, text: &str) {
    if text.is_empty() {
        return;
    }
    match turns.last_mut() {
        Some(last) if last.role == role => last.content.push_str(text),
        _ => turns.push(ContextTurn {
            role: role.to_string(),
            content: text.to_string(),
        }),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn no_terminal(_: &str) -> Option<String> {
        None
    }

    #[test]
    fn an_edit_with_a_diff_becomes_an_edit_card() {
        let call = acp::ToolCall::new("t1", "Edit main.rs")
            .kind(acp::ToolKind::Edit)
            .content(vec![acp::ToolCallContent::Diff(
                acp::Diff::new("/repo/src/main.rs", "fn main() {}\n").old_text("fn old() {}\n"),
            )]);
        let (name, args) = ToolTrack::from_call(&call).antre_call();
        assert_eq!(name, "Edit");
        assert_eq!(args["file_path"], "/repo/src/main.rs");
        assert_eq!(args["old_string"], "fn old() {}\n");
        assert_eq!(args["new_string"], "fn main() {}\n");
    }

    #[test]
    fn a_diff_without_old_text_is_a_new_file() {
        let call = acp::ToolCall::new("t1", "Create notes.md")
            .kind(acp::ToolKind::Edit)
            .content(vec![acp::ToolCallContent::Diff(acp::Diff::new(
                "notes.md",
                "# Notes\n",
            ))]);
        let (name, args) = ToolTrack::from_call(&call).antre_call();
        assert_eq!(name, "Write");
        assert_eq!(args["content"], "# Notes\n");
    }

    #[test]
    fn diffs_sent_in_an_update_reach_the_final_call() {
        let call = acp::ToolCall::new("t1", "Edit lib.rs").kind(acp::ToolKind::Edit);
        let mut track = ToolTrack::from_call(&call);
        assert_eq!(track.antre_call().1["file_path"], "Edit lib.rs");
        track.apply(
            &acp::ToolCallUpdateFields::new()
                .status(acp::ToolCallStatus::Completed)
                .content(vec![acp::ToolCallContent::Diff(
                    acp::Diff::new("lib.rs", "b\n").old_text("a\n"),
                )]),
        );
        assert_eq!(track.antre_call().1["new_string"], "b\n");
    }

    #[test]
    fn commands_map_to_exec_with_their_output() {
        let call = acp::ToolCall::new("t2", "Run tests")
            .kind(acp::ToolKind::Execute)
            .raw_input(json!({ "command": "cargo test" }))
            .raw_output(json!({ "exit_code": 1 }))
            .content(vec![acp::ToolCallContent::from("1 failed")]);
        let track = ToolTrack::from_call(&call);
        let (name, args) = track.antre_call();
        assert_eq!(name, "exec");
        assert_eq!(args["command"], "cargo test");
        let result = track.antre_result(&no_terminal);
        assert_eq!(result["stdout"], "1 failed");
        assert_eq!(result["exit_code"], 1);
        assert_eq!(track.approval_description(), "Run tests: cargo test");
    }

    #[test]
    fn terminal_output_comes_from_the_client_terminal() {
        let call = acp::ToolCall::new("t3", "ls")
            .kind(acp::ToolKind::Execute)
            .content(vec![acp::ToolCallContent::Terminal(acp::Terminal::new(
                "terminal-1",
            ))]);
        let output = |id: &str| (id == "terminal-1").then(|| "a.txt".to_string());
        assert_eq!(
            ToolTrack::from_call(&call).antre_result(&output)["stdout"],
            "a.txt"
        );
    }

    #[test]
    fn unknown_kinds_keep_the_agent_title() {
        let call = acp::ToolCall::new("t4", "Think hard").raw_input(json!({ "depth": 3 }));
        let (name, args) = ToolTrack::from_call(&call).antre_call();
        assert_eq!(name, "Think hard");
        assert_eq!(args["depth"], 3);
    }

    #[test]
    fn plans_keep_order_and_status() {
        let plan = acp::Plan::new(vec![
            acp::PlanEntry::new(
                "Read the code",
                acp::PlanEntryPriority::High,
                acp::PlanEntryStatus::Completed,
            ),
            acp::PlanEntry::new(
                "Fix the bug",
                acp::PlanEntryPriority::Medium,
                acp::PlanEntryStatus::InProgress,
            ),
        ]);
        let entries = plan_entries(&plan);
        assert_eq!(entries[0].status, PlanEntryStatus::Completed);
        assert_eq!(entries[1].content, "Fix the bug");
        assert_eq!(entries[1].status, PlanEntryStatus::InProgress);
    }

    #[test]
    fn replayed_chunks_merge_per_speaker() {
        let mut turns = Vec::new();
        push_replayed_chunk(&mut turns, "user", "Hel");
        push_replayed_chunk(&mut turns, "user", "lo");
        push_replayed_chunk(&mut turns, "assistant", "Hi");
        push_replayed_chunk(&mut turns, "assistant", "");
        assert_eq!(turns.len(), 2);
        assert_eq!(turns[0].content, "Hello");
        assert_eq!(turns[1].role, "assistant");
    }
}
