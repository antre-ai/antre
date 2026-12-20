//! What a session's agent is doing, read from the `chat` events the gateway
//! broadcasts: running, the tool it runs now, or why its last turn failed.

use std::collections::HashMap;

use {
    serde::Serialize,
    serde_json::{Map, Value},
};

/// Characters kept of an error reason or of the main argument of a tool.
const SHORT: usize = 80;

/// Characters kept of each argument: more, as the end of a path says which file it is.
const ARGUMENT: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolActivity {
    pub name: String,
    /// The argument that says what the call does: a command, a path, a URL.
    pub detail: Option<String>,
    /// What the interface names the call with, as its card does: its texts and numbers, cut short.
    pub args: Map<String, Value>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub running: bool,
    pub tool: Option<ToolActivity>,
    /// Why the last turn failed; cleared by the next turn.
    pub error: Option<String>,
}

impl Activity {
    #[must_use]
    pub fn is_idle(&self) -> bool {
        *self == Self::default()
    }
}

/// The part of a `chat` event that moves a session's activity.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChatSignal {
    /// A turn is under way (thinking, streaming, retrying).
    Working,
    ToolStarted(ToolActivity),
    ToolEnded,
    /// The turn ended with a reply; `visible` when it has something to read.
    Replied {
        visible: bool,
    },
    Failed(String),
    Aborted,
    Cleared,
}

fn shorten(text: &str, max: usize) -> String {
    let line = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or_default();
    if line.chars().count() <= max {
        return line.to_string();
    }
    let mut cut: String = line.chars().take(max - 1).collect();
    cut.push('…');
    cut
}

fn non_empty(value: Option<&Value>) -> Option<&str> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

/// The error's own short title first: details can run to paragraphs.
fn error_reason(payload: &Value) -> String {
    let error = payload.get("error");
    let reason = match error {
        Some(Value::String(text)) => Some(text.as_str()),
        Some(object) => non_empty(object.get("title"))
            .or_else(|| non_empty(object.get("message")))
            .or_else(|| non_empty(object.get("detail"))),
        None => None,
    }
    .or_else(|| non_empty(payload.get("message")))
    .unwrap_or("error");
    shorten(reason, SHORT)
}

/// Argument keys that name what a tool call acts on, most telling first.
const DETAIL_KEYS: &[&str] = &[
    "command",
    "cmd",
    "url",
    "query",
    "path",
    "file_path",
    "pattern",
    "name",
    "action",
];

fn tool_detail(arguments: Option<&Value>) -> Option<String> {
    let arguments = arguments?;
    if let Some(text) = non_empty(Some(arguments)) {
        return Some(shorten(text, SHORT));
    }
    DETAIL_KEYS
        .iter()
        .find_map(|key| non_empty(arguments.get(*key)))
        .map(|text| shorten(text, SHORT))
}

/// What names a call inside one of its objects: `job.name`, `data.entity_id`. The rest of an object, such as the
/// environment of a program, stays out of the rows.
const NESTED_KEYS: &[&str] = &["name", "entity_id"];

fn short_value(value: &Value) -> Option<Value> {
    match value {
        Value::String(_) => non_empty(Some(value)).map(|text| shorten(text, ARGUMENT).into()),
        Value::Number(_) => Some(value.clone()),
        _ => None,
    }
}

fn tool_args(arguments: Option<&Value>) -> Map<String, Value> {
    let Some(arguments) = arguments.and_then(Value::as_object) else {
        return Map::new();
    };
    arguments
        .iter()
        .filter_map(|(key, value)| {
            let short = match value.as_object() {
                Some(object) => {
                    let names: Map<String, Value> = NESTED_KEYS
                        .iter()
                        .filter_map(|name| {
                            Some(((*name).to_string(), short_value(object.get(*name)?)?))
                        })
                        .collect();
                    (!names.is_empty()).then_some(Value::Object(names))
                },
                None => short_value(value),
            };
            Some((key.clone(), short?))
        })
        .collect()
}

/// `None` for events that change nothing (queue, notices, compaction…).
#[must_use]
pub fn classify(payload: &Value) -> Option<ChatSignal> {
    let state = payload.get("state")?.as_str()?;
    Some(match state {
        "thinking" | "thinking_text" | "delta" | "retrying" | "running" | "iteration"
        | "voice_pending" => ChatSignal::Working,
        "tool_call_start" => ChatSignal::ToolStarted(ToolActivity {
            name: non_empty(payload.get("toolName"))
                .unwrap_or("tool")
                .to_string(),
            detail: tool_detail(payload.get("arguments")),
            args: tool_args(payload.get("arguments")),
        }),
        "tool_call_end" => ChatSignal::ToolEnded,
        "final" => ChatSignal::Replied {
            visible: non_empty(payload.get("text")).is_some()
                || non_empty(payload.get("audio")).is_some(),
        },
        "error" => ChatSignal::Failed(error_reason(payload)),
        "aborted" => ChatSignal::Aborted,
        "session_cleared" => ChatSignal::Cleared,
        _ => return None,
    })
}

#[must_use]
pub fn next(current: &Activity, signal: &ChatSignal) -> Activity {
    match signal {
        ChatSignal::Working => Activity {
            running: true,
            tool: current.tool.clone(),
            error: None,
        },
        ChatSignal::ToolStarted(tool) => Activity {
            running: true,
            tool: Some(tool.clone()),
            error: None,
        },
        ChatSignal::ToolEnded => Activity {
            running: true,
            tool: None,
            error: None,
        },
        ChatSignal::Replied { .. } | ChatSignal::Aborted | ChatSignal::Cleared => {
            Activity::default()
        },
        ChatSignal::Failed(reason) => Activity {
            running: false,
            tool: None,
            error: Some(reason.clone()),
        },
    }
}

/// Activity of every session that is doing something or failed.
#[derive(Debug, Default)]
pub struct ActivityTracker {
    sessions: std::sync::Mutex<HashMap<String, Activity>>,
}

impl ActivityTracker {
    /// Apply `signal`; returns the new activity when it changed.
    pub fn apply(&self, session_key: &str, signal: &ChatSignal) -> Option<Activity> {
        let mut sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let current = sessions.get(session_key).cloned().unwrap_or_default();
        let updated = next(&current, signal);
        if updated == current {
            return None;
        }
        if updated.is_idle() {
            sessions.remove(session_key);
        } else {
            sessions.insert(session_key.to_string(), updated.clone());
        }
        Some(updated)
    }

    #[must_use]
    pub fn get(&self, session_key: &str) -> Activity {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(session_key)
            .cloned()
            .unwrap_or_default()
    }

    #[must_use]
    pub fn snapshot(&self) -> HashMap<String, Activity> {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub fn forget(&self, session_key: &str) {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(session_key);
    }
}

#[cfg(test)]
#[path = "activity_tests.rs"]
mod tests;
