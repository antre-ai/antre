//! What a compacted session still needs and the system prompt does not send:
//! the goal and plan, the task lists, the files last modified and the skills
//! in use. Instructions and memory are already in every system prompt.

use std::collections::HashSet;

use serde_json::Value;

use crate::compaction_run::{build_state_message, is_compaction_message};

const MAX_FILES: usize = 5;
const MAX_SKILLS: usize = 5;
const MAX_SKILL_CHARS: usize = 20_000;

const EDIT_TOOLS: [&str; 3] = ["Write", "Edit", "MultiEdit"];
const SKILL_TOOL: &str = "read_skill";
const TASK_TOOL: &str = "task_list";

/// A finished tool call found in the transcript.
struct Call<'a> {
    id: Option<&'a str>,
    arguments: &'a Value,
    result: &'a Value,
}

impl<'a> Call<'a> {
    fn argument(&self, key: &str) -> Option<&'a str> {
        self.arguments
            .get(key)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
    }
}

/// Successful calls to `tools`, newest first.
fn calls<'a>(transcript: &'a [Value], tools: &'a [&str]) -> impl Iterator<Item = Call<'a>> {
    transcript.iter().rev().filter_map(move |entry| {
        let tool = entry.get("tool_name").and_then(Value::as_str)?;
        let succeeded = entry.get("success").and_then(Value::as_bool) == Some(true);
        (succeeded && tools.contains(&tool)).then(|| Call {
            id: entry.get("tool_call_id").and_then(Value::as_str),
            arguments: entry.get("arguments").unwrap_or(&Value::Null),
            result: entry.get("result").unwrap_or(&Value::Null),
        })
    })
}

fn distinct(values: impl Iterator<Item = String>, max: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    values
        .filter(|value| seen.insert(value.clone()))
        .take(max)
        .collect()
}

fn modified_files(transcript: &[Value]) -> Vec<String> {
    let paths = calls(transcript, &EDIT_TOOLS)
        .filter_map(|call| call.argument("file_path").map(str::to_string));
    distinct(paths, MAX_FILES)
}

fn task_lists(transcript: &[Value]) -> Vec<String> {
    let lists = calls(transcript, &[TASK_TOOL])
        .map(|call| call.argument("list_id").unwrap_or("default").to_string())
        .filter(|list| list != "*");
    distinct(lists, MAX_FILES)
}

/// `(name, body)` of the skills last loaded, without those `kept` still shows.
fn skills(transcript: &[Value], kept: &[Value], mut budget: usize) -> Vec<(String, String)> {
    let shown: HashSet<&str> = kept
        .iter()
        .filter(|entry| entry.get("result").is_some_and(Value::is_object))
        .filter_map(|entry| entry.get("tool_call_id").and_then(Value::as_str))
        .collect();
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for call in calls(transcript, &[SKILL_TOOL]) {
        let (Some(name), Some(body)) = (
            call.argument("name"),
            call.result.get("body").and_then(Value::as_str),
        ) else {
            continue;
        };
        if found.len() == MAX_SKILLS || !seen.insert(name) {
            continue;
        }
        if call.id.is_some_and(|id| shown.contains(id)) {
            continue;
        }
        let body = &body[..body.floor_char_boundary(MAX_SKILL_CHARS.min(budget))];
        if body.is_empty() {
            break;
        }
        budget -= body.len();
        found.push((name.to_string(), body.to_string()));
    }
    found
}

/// Add the session state after the summary in `kept`. `goal_and_plan` comes
/// from the runtime, the rest from the whole `transcript`.
pub(super) fn add_session_state(
    kept: &mut Vec<Value>,
    transcript: &[Value],
    goal_and_plan: Option<&str>,
    max_skill_chars: usize,
) {
    let Some(summary) = kept.iter().rposition(is_compaction_message) else {
        return;
    };
    let mut sections = Vec::new();
    if let Some(text) = goal_and_plan {
        sections.push(format!("## Goal and plan\n{text}"));
    }
    let lists = task_lists(transcript);
    if !lists.is_empty() {
        sections.push(format!(
            "## Task lists\nRead them with the `{TASK_TOOL}` tool: {}",
            lists.join(", ")
        ));
    }
    let files = modified_files(transcript);
    if !files.is_empty() {
        sections.push(format!(
            "## Recently modified files\n- {}",
            files.join("\n- ")
        ));
    }
    for (name, body) in skills(transcript, kept, max_skill_chars) {
        sections.push(format!("## Skill in use: {name}\n{body}"));
    }
    if sections.is_empty() {
        return;
    }
    let body = format!(
        "Where the session stands, given back because older messages were summarised. This is \
         context, not a new request.\n\n{}",
        sections.join("\n\n")
    );
    kept.insert(summary + 1, build_state_message(&body));
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    fn call(id: &str, tool: &str, arguments: Value, result: Value) -> Value {
        json!({
            "role": "tool_result", "tool_call_id": id, "tool_name": tool,
            "arguments": arguments, "success": true, "result": result,
        })
    }

    fn edit(path: &str) -> Value {
        call(
            path,
            "Edit",
            json!({"file_path": path}),
            json!({"ok": true}),
        )
    }

    fn skill(id: &str, name: &str, body: &str) -> Value {
        call(
            id,
            "read_skill",
            json!({"name": name}),
            json!({"name": name, "body": body}),
        )
    }

    fn summary() -> Vec<Value> {
        vec![
            json!({"role": "user", "content": "first"}),
            json!({"role": "user", "content": "[Conversation Summary]\n\nnotes"}),
            json!({"role": "user", "content": "recent"}),
        ]
    }

    fn state(transcript: &[Value], plan: Option<&str>) -> Option<String> {
        let mut kept = summary();
        add_session_state(&mut kept, transcript, plan, 48_000);
        (kept.len() == 4).then(|| kept[2]["content"].as_str().unwrap().to_string())
    }

    #[test]
    fn the_last_five_modified_files_are_listed_newest_first() {
        let mut transcript: Vec<Value> = (0..7).map(|n| edit(&format!("/f{n}"))).collect();
        transcript.push(edit("/f3"));
        let mut failed = edit("/failed");
        failed["success"] = json!(false);
        transcript.push(failed);
        assert_eq!(modified_files(&transcript), [
            "/f3", "/f6", "/f5", "/f4", "/f2"
        ]);
    }

    #[test]
    fn goal_plan_tasks_and_skills_come_after_the_summary() {
        let transcript = [
            skill("a", "deploy", "deploy steps"),
            call(
                "t",
                "task_list",
                json!({"action": "list", "list_id": "release"}),
                json!({}),
            ),
        ];
        let text = state(&transcript, Some("Plan (1/2 done)")).unwrap();
        assert!(text.starts_with("[Session state]\n\n"));
        for expected in ["Plan (1/2 done)", "release", "deploy steps"] {
            assert!(text.contains(expected), "{expected} in {text}");
        }
    }

    #[test]
    fn nothing_to_say_adds_no_message() {
        assert_eq!(state(&[], None), None);
        let mut untouched = vec![json!({"role": "user", "content": "x"})];
        add_session_state(&mut untouched, &[edit("/f")], Some("plan"), 48_000);
        assert_eq!(untouched.len(), 1);
    }

    #[test]
    fn a_skill_still_in_the_kept_messages_is_not_repeated() {
        let loaded = skill("a", "deploy", "deploy steps");
        let transcript = std::slice::from_ref(&loaded);
        assert!(skills(transcript, transcript, 1_000).is_empty());
        // Pruned output is a placeholder string, so the body is gone.
        let mut pruned = loaded.clone();
        pruned["result"] = json!("[Old tool output cleared to save context space]");
        assert_eq!(skills(transcript, &[pruned], 1_000).len(), 1);
    }

    #[test]
    fn skills_share_one_budget() {
        let transcript = [
            skill("a", "old", &"o".repeat(600)),
            skill("b", "new", &"n".repeat(600)),
        ];
        let found = skills(&transcript, &[], 1_000);
        assert_eq!(found[0], ("new".to_string(), "n".repeat(600)));
        assert_eq!(found[1].1.len(), 400);
    }
}
