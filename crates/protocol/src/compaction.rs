//! Compaction boundaries in an append-only session transcript.
//!
//! Compaction never rewrites a transcript: it appends a boundary entry that
//! carries the summary and the compacted context. The model sees the last
//! boundary's context followed by every entry after it, while clients show the
//! whole transcript with each boundary as a divider. See
//! `docs/src/compaction.md`.

use std::{
    borrow::Cow,
    hash::{DefaultHasher, Hash, Hasher},
};

use {
    serde::{Deserialize, Serialize},
    serde_json::Value,
};

/// The `role` tag of a boundary entry in the session JSONL.
pub const ROLE: &str = "compaction";
/// Prefix of the user message every summarising strategy produces.
pub const SUMMARY_PREFIX: &str = "[Conversation Summary]\n\n";
/// Prefix of the middle marker `recency_preserving` produces.
pub const COMPACTED_MARKER_PREFIX: &str = "[Conversation Compacted]\n\n";

/// Ends a summary. What follows is addressed to the model: clients and the
/// next summary leave it out.
pub const SUMMARY_END: &str = "\n\n[End of summary]\n\n";

/// Why a session stopped compacting by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompactionPause {
    /// The context filled up again right after several compactions in a row.
    Refilling,
    /// A compaction could not make the context small enough.
    NoRoom,
    /// Several compactions in a row failed.
    Failing,
}

impl CompactionPause {
    /// What happened and what the user can do, in English.
    #[must_use]
    pub const fn message(self) -> &'static str {
        match self {
            Self::Refilling => {
                "Automatic compaction is paused: the context filled up again right after each of \
                 the last three compactions. A file or a command output is probably too large: ask \
                 for smaller parts of it. `/compact` followed by what to keep, or `/clear`, starts \
                 automatic compaction again. It also starts again after a few more turns."
            },
            Self::NoRoom => {
                "Automatic compaction is paused: it could not free enough room. What is left is \
                 mostly the instructions, the tools and the summary itself. Choose a model with a \
                 larger context window, turn off tools you do not need, or use `/clear`. It is \
                 tried again after a few more turns."
            },
            Self::Failing => {
                "Automatic compaction is paused: it failed three times in a row. Try `/compact`, \
                 which shows the error, or choose another compaction model in Settings › Memory. \
                 It is tried again after a few more turns."
            },
        }
    }
}

/// `body` without what [`SUMMARY_END`] separates from it.
#[must_use]
pub fn without_note(body: &str) -> &str {
    body.rsplit_once(SUMMARY_END)
        .map_or(body, |(summary, _)| summary)
}

/// A compaction boundary, stored as `{"role": "compaction", ...}`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompactionBoundary {
    /// Summary shown when the divider is opened, without its prefix.
    pub summary: String,
    /// What the model sees in place of every entry before the boundary: the
    /// strategy's output (summary message plus any messages it kept).
    /// Display payloads leave it out.
    #[serde(default)]
    pub context: Vec<Value>,
    /// Transcript entries before the boundary, earlier boundaries included.
    #[serde(default)]
    pub compacted_messages: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<u64>,
    /// Built at read time from a session compacted before boundaries existed,
    /// whose summary is an ordinary user message the model still reads.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub legacy: bool,
}

impl CompactionBoundary {
    /// A boundary for `context`, taking the summary from its newest
    /// summary-shaped message.
    #[must_use]
    pub fn new(context: Vec<Value>, compacted_messages: u32, created_at: Option<u64>) -> Self {
        Self {
            summary: summary_body(&context).unwrap_or_default().to_string(),
            context,
            compacted_messages,
            created_at,
            legacy: false,
        }
    }

    /// The JSONL entry for this boundary.
    #[must_use]
    pub fn to_value(&self) -> Value {
        crate::message::PersistedMessage::Compaction(self.clone()).to_value()
    }
}

/// Whether `entry` is a boundary.
#[must_use]
pub fn is_boundary(entry: &Value) -> bool {
    entry.get("role").and_then(Value::as_str) == Some(ROLE)
}

/// Index of the last boundary in a transcript.
#[must_use]
pub fn last_boundary(entries: &[Value]) -> Option<usize> {
    entries.iter().rposition(is_boundary)
}

/// What the model sees of a transcript: the last boundary's context, then the
/// entries after it. Borrows when the transcript has no boundary.
#[must_use]
pub fn model_context(entries: &[Value]) -> Cow<'_, [Value]> {
    let Some(index) = last_boundary(entries) else {
        return Cow::Borrowed(entries);
    };
    let mut context: Vec<Value> = boundary_context(&entries[index])
        .iter()
        .cloned()
        .map(without_usage)
        .collect();
    context.extend_from_slice(&entries[index + 1..]);
    Cow::Owned(context)
}

/// Identifies a model context, so a summary written from a snapshot can be
/// checked against the session before it replaces anything. Only comparable
/// within one process.
#[must_use]
pub fn context_fingerprint(messages: &[Value]) -> u64 {
    let mut hasher = DefaultHasher::new();
    messages.len().hash(&mut hasher);
    for message in messages {
        message.hash(&mut hasher);
    }
    hasher.finish()
}

/// [`model_context`] for an owned transcript, without cloning entries.
#[must_use]
pub fn into_model_context(entries: Vec<Value>) -> Vec<Value> {
    let mut builder = ModelContextBuilder::default();
    for entry in entries {
        builder.push(entry);
    }
    builder.finish()
}

/// Builds the model context one transcript entry at a time, so a reader only
/// keeps what follows the last boundary in memory.
#[derive(Debug, Default)]
pub struct ModelContextBuilder {
    entries: Vec<Value>,
}

impl ModelContextBuilder {
    /// Add the next transcript entry; a boundary replaces everything so far.
    pub fn push(&mut self, entry: Value) {
        if !is_boundary(&entry) {
            self.entries.push(entry);
            return;
        }
        self.entries = take_context(entry);
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    #[must_use]
    pub fn finish(self) -> Vec<Value> {
        self.entries
    }
}

fn boundary_context(entry: &Value) -> &[Value] {
    entry
        .get("context")
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn take_context(mut entry: Value) -> Vec<Value> {
    match entry.get_mut("context").map(Value::take) {
        Some(Value::Array(context)) => context.into_iter().map(without_usage).collect(),
        _ => Vec::new(),
    }
}

/// Token counts the provider reported for a message's request.
const USAGE_KEYS: [&str; 8] = [
    "inputTokens",
    "outputTokens",
    "cacheReadTokens",
    "cacheWriteTokens",
    "requestInputTokens",
    "requestOutputTokens",
    "requestCacheReadTokens",
    "requestCacheWriteTokens",
];

/// A reply a boundary kept reports the request before compaction, far larger
/// than the context now is; context size estimates must not see it.
fn without_usage(mut entry: Value) -> Value {
    if let Some(object) = entry.as_object_mut() {
        for key in USAGE_KEYS {
            object.remove(key);
        }
    }
    entry
}

/// The body of the newest summary-shaped message in `messages`.
#[must_use]
pub fn summary_body(messages: &[Value]) -> Option<&str> {
    messages.iter().rev().find_map(|message| {
        let content = message.get("content").and_then(Value::as_str)?;
        content
            .strip_prefix(SUMMARY_PREFIX)
            .or_else(|| content.strip_prefix(COMPACTED_MARKER_PREFIX))
            .map(without_note)
    })
}

/// The summary body of a user message a strategy wrote into a transcript
/// before boundaries existed. Messages a person or a channel sent carry a
/// sequence number, a run id or channel metadata; a strategy's never do.
#[must_use]
pub fn legacy_summary_body(entry: &Value) -> Option<&str> {
    if entry.get("role").and_then(Value::as_str) != Some("user") {
        return None;
    }
    if ["seq", "run_id", "channel", "origin"]
        .iter()
        .any(|field| entry.get(*field).is_some_and(|value| !value.is_null()))
    {
        return None;
    }
    summary_body(std::slice::from_ref(entry))
}

/// The form of a transcript entry clients receive: a boundary without its
/// context, and a recognisable legacy summary as a legacy boundary. Every
/// other entry is returned unchanged, so indices still name the same entries.
#[must_use]
pub fn display_entry(mut entry: Value) -> Value {
    if is_boundary(&entry) {
        if let Some(object) = entry.as_object_mut() {
            object.remove("context");
        }
        return entry;
    }
    let Some(summary) = legacy_summary_body(&entry) else {
        return entry;
    };
    let mut shown = CompactionBoundary {
        summary: summary.to_string(),
        context: Vec::new(),
        compacted_messages: 0,
        created_at: entry.get("created_at").and_then(Value::as_u64),
        legacy: true,
    }
    .to_value();
    if let Some(object) = shown.as_object_mut() {
        object.remove("context");
    }
    shown
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    fn boundary(context: Vec<Value>, compacted: u32) -> Value {
        CompactionBoundary::new(context, compacted, Some(1)).to_value()
    }

    #[test]
    fn boundary_round_trips_with_its_role_tag() {
        let entry = boundary(
            vec![json!({"role": "user", "content": "[Conversation Summary]\n\nbody"})],
            3,
        );
        assert_eq!(entry["role"], ROLE);
        assert_eq!(entry["summary"], "body");
        assert_eq!(entry["compacted_messages"], 3);
        let parsed: crate::message::PersistedMessage = serde_json::from_value(entry).unwrap();
        assert!(matches!(
            parsed,
            crate::message::PersistedMessage::Compaction(CompactionBoundary { summary, .. })
                if summary == "body"
        ));
    }

    #[test]
    fn the_note_to_the_model_is_not_part_of_the_summary() {
        let content = format!("{SUMMARY_PREFIX}body{SUMMARY_END}Carry on.");
        let entry = boundary(vec![json!({"role": "user", "content": content})], 1);
        assert_eq!(entry["summary"], "body");
        assert_eq!(without_note("no note"), "no note");
    }

    #[test]
    fn kept_replies_lose_their_pre_compaction_usage() {
        let kept = json!({"role": "assistant", "content": "kept", "requestInputTokens": 180_000, "inputTokens": 900, "outputTokens": 40});
        let after = json!({"role": "assistant", "content": "after", "requestInputTokens": 12_000});
        let transcript = vec![
            json!({"role": "user", "content": "old"}),
            boundary(vec![json!({"role": "user", "content": "summary"}), kept], 1),
            after.clone(),
        ];
        let expected = vec![
            json!({"role": "user", "content": "summary"}),
            json!({"role": "assistant", "content": "kept"}),
            after,
        ];
        assert_eq!(model_context(&transcript).into_owned(), expected);
        assert_eq!(into_model_context(transcript), expected);
    }

    #[test]
    fn transcript_without_boundary_is_its_own_context() {
        let entries = vec![json!({"role": "user", "content": "hi"})];
        assert!(matches!(model_context(&entries), Cow::Borrowed(_)));
        assert_eq!(into_model_context(entries.clone()), entries);
    }

    #[test]
    fn context_starts_at_the_last_boundary() {
        let summary_one = json!({"role": "user", "content": "[Conversation Summary]\n\none"});
        let summary_two = json!({"role": "user", "content": "[Conversation Summary]\n\ntwo"});
        let kept = json!({"role": "assistant", "content": "kept"});
        let entries = vec![
            json!({"role": "user", "content": "a"}),
            json!({"role": "assistant", "content": "b"}),
            boundary(vec![summary_one], 2),
            json!({"role": "user", "content": "c"}),
            boundary(vec![summary_two.clone(), kept.clone()], 4),
            json!({"role": "user", "content": "d"}),
        ];
        let expected = vec![summary_two, kept, json!({"role": "user", "content": "d"})];
        assert_eq!(model_context(&entries).into_owned(), expected);
        assert_eq!(into_model_context(entries), expected);
    }

    #[test]
    fn fingerprint_changes_with_any_message() {
        let messages = vec![
            json!({"role": "user", "content": "a"}),
            json!({"role": "assistant", "content": "b"}),
        ];
        let same = context_fingerprint(&messages);
        assert_eq!(context_fingerprint(&messages.clone()), same);
        assert_ne!(context_fingerprint(&messages[..1]), same);
        let edited = vec![
            messages[0].clone(),
            json!({"role": "assistant", "content": "c"}),
        ];
        assert_ne!(context_fingerprint(&edited), same);
    }

    #[test]
    fn display_entry_drops_the_context_and_keeps_other_entries() {
        let entry = boundary(
            vec![json!({"role": "user", "content": "[Conversation Summary]\n\ns"})],
            1,
        );
        let shown = display_entry(entry);
        assert!(shown.get("context").is_none());
        assert_eq!(shown["summary"], "s");
        let plain = json!({"role": "user", "content": "hello", "seq": 1});
        assert_eq!(display_entry(plain.clone()), plain);
    }

    #[test]
    fn legacy_summary_becomes_a_legacy_boundary_for_display() {
        let legacy = json!({
            "role": "user",
            "content": "[Conversation Summary]\n\nold body",
            "created_at": 42,
        });
        let shown = display_entry(legacy);
        assert_eq!(shown["role"], ROLE);
        assert_eq!(shown["summary"], "old body");
        assert_eq!(shown["legacy"], true);
        assert_eq!(shown["created_at"], 42);
        assert!(shown.get("context").is_none());
    }

    #[test]
    fn typed_summary_prefix_from_a_person_is_not_a_legacy_boundary() {
        let typed = json!({
            "role": "user",
            "content": "[Conversation Summary]\n\nI typed this",
            "seq": 7,
        });
        assert!(legacy_summary_body(&typed).is_none());
        assert_eq!(display_entry(typed.clone()), typed);
    }

    #[test]
    fn summary_body_prefers_the_newest_summary() {
        let messages = vec![
            json!({"role": "user", "content": "[Conversation Summary]\n\nold"}),
            json!({"role": "user", "content": "[Conversation Compacted]\n\nnew"}),
        ];
        assert_eq!(summary_body(&messages), Some("new"));
        assert_eq!(summary_body(&[]), None);
    }
}
