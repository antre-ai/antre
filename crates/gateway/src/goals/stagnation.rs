//! Cross-turn "no progress" guard for goals.
//!
//! The goal loop re-prompts the agent after every turn (see
//! [`super::check::continuation`]). Without this guard it keeps doing so even
//! when the agent ends turn after turn with the same status and no tool call,
//! making no real progress — the terminal status observed repeated for days.
//!
//! This reuses [`antre_agents::turn_stagnation_detector::TurnStagnationDetector`],
//! the same detector the in-run auto-continuation guard uses, so the two
//! re-prompt mechanisms share one definition of "stuck". State is kept per
//! session in memory, mirroring the sibling [`super::retry`] module; it is
//! rebuilt after a restart, which is harmless — the guard just needs a few
//! fresh turns to trip again.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

use {
    antre_agents::turn_stagnation_detector::{TurnProgress, TurnStagnationDetector},
    antre_sessions::{message::PersistedMessage, store::SessionStore},
};

/// Messages read from the tail of the session to judge the just-finished turn.
/// A stalled turn is short (the goal prompt plus a status reply); this only
/// needs to reach back past the current turn's tool activity.
const TURN_SCAN_MESSAGES: usize = 50;

static DETECTORS: OnceLock<Mutex<HashMap<String, TurnStagnationDetector>>> = OnceLock::new();

fn detectors() -> &'static Mutex<HashMap<String, TurnStagnationDetector>> {
    DETECTORS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Forget a session's window. Called when a goal is (re)started, stopped or
/// cleared so a new pursuit starts fresh, and while the guard is off.
pub(crate) fn reset(session_key: &str) {
    detectors()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(session_key);
}

/// Record the just-finished turn against the session's window and report how
/// it moved. `window` and `similarity_percent` come from the current `tools`
/// config, so a running goal follows a config reload on its next turn.
pub(crate) fn observe(
    session_key: &str,
    window: usize,
    similarity_percent: u32,
    terminal: &TerminalTurn,
) -> TurnProgress {
    let mut detectors = detectors().lock().unwrap_or_else(|e| e.into_inner());
    let detector = detectors
        .entry(session_key.to_string())
        .or_insert_with(|| TurnStagnationDetector::new(window, similarity_percent));
    detector.reconfigure(window, similarity_percent);
    detector.observe_turn(&terminal.text, terminal.used_tools)
}

/// How the just-finished goal turn ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TerminalTurn {
    /// The final assistant message's text.
    pub(crate) text: String,
    /// Whether the turn made at least one tool call (any assistant tool call
    /// or tool result since the message that started the turn).
    pub(crate) used_tools: bool,
}

/// Read the just-finished turn from the session store: the final assistant
/// text and whether the turn used any tool. `None` when the turn produced no
/// assistant text to compare (nothing to judge).
pub(crate) async fn terminal_turn(store: &SessionStore, session_key: &str) -> Option<TerminalTurn> {
    let messages = store
        .read_last_n_typed(session_key, TURN_SCAN_MESSAGES)
        .await
        .ok()?;
    let mut text: Option<String> = None;
    let mut used_tools = false;
    // Walk back to the message that started this turn; everything after it
    // belongs to the turn the check is judging.
    for message in messages.iter().rev() {
        match message {
            // A steered message joins a turn already running.
            PersistedMessage::User { steered: false, .. } => break,
            PersistedMessage::Assistant {
                content,
                tool_calls,
                ..
            } => {
                if text.is_none() && !content.trim().is_empty() {
                    text = Some(content.clone());
                }
                if tool_calls.as_ref().is_some_and(|calls| !calls.is_empty()) {
                    used_tools = true;
                }
            },
            PersistedMessage::Tool { .. } | PersistedMessage::ToolResult { .. } => {
                used_tools = true;
            },
            _ => {},
        }
    }
    text.map(|text| TerminalTurn { text, used_tools })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assistant(content: &str, has_tool_call: bool) -> PersistedMessage {
        let tool_calls = has_tool_call.then(|| {
            vec![antre_protocol::message::PersistedToolCall {
                id: "t1".into(),
                call_type: "function".into(),
                function: antre_protocol::message::PersistedFunction {
                    name: "exec".into(),
                    arguments: "{\"command\":\"git status\"}".into(),
                },
                metadata: None,
            }]
        });
        PersistedMessage::Assistant {
            content: content.into(),
            created_at: None,
            model: None,
            provider: None,
            account_id: None,
            account_label: None,
            input_tokens: None,
            output_tokens: None,
            cache_read_tokens: None,
            cache_write_tokens: None,
            duration_ms: None,
            request_input_tokens: None,
            request_output_tokens: None,
            request_cache_read_tokens: None,
            request_cache_write_tokens: None,
            tool_calls,
            reasoning: None,
            reasoning_ms: None,
            interrupted: false,
            llm_api_response: None,
            audio: None,
            seq: None,
            run_id: None,
        }
    }

    fn user(content: &str) -> PersistedMessage {
        PersistedMessage::User {
            content: antre_protocol::message::MessageContent::Text(content.into()),
            created_at: None,
            audio: None,
            documents: None,
            channel: None,
            seq: None,
            run_id: None,
            steered: false,
            origin: None,
        }
    }

    async fn turn_of(messages: &[PersistedMessage]) -> Option<TerminalTurn> {
        let dir = match tempfile::tempdir() {
            Ok(dir) => dir,
            Err(error) => panic!("no temporary directory: {error}"),
        };
        let store = SessionStore::new(dir.path().to_path_buf());
        for message in messages {
            if let Err(error) = store.append_typed("main", message).await {
                panic!("the message was not saved: {error}");
            }
        }
        terminal_turn(&store, "main").await
    }

    fn tool_result() -> PersistedMessage {
        PersistedMessage::ToolResult {
            tool_call_id: "t1".into(),
            tool_name: "exec".into(),
            arguments: None,
            success: true,
            result: None,
            error: None,
            reasoning: None,
            reasoning_ms: None,
            created_at: None,
            run_id: None,
        }
    }

    #[tokio::test]
    async fn a_status_only_turn_used_no_tools() {
        let turn = turn_of(&[
            user("[Goal, turn 7] Keep working toward the goal"),
            assistant("Both jobs are still in progress.", false),
        ])
        .await;
        assert_eq!(
            turn,
            Some(TerminalTurn {
                text: "Both jobs are still in progress.".into(),
                used_tools: false,
            })
        );
    }

    #[tokio::test]
    async fn a_turn_with_tool_work_reports_used_tools_and_the_final_text() {
        let turn = turn_of(&[
            user("[Goal, turn 8] Keep working toward the goal"),
            assistant("Running the suite.", true),
            tool_result(),
            assistant("Ran the suite; two tests still fail.", false),
        ])
        .await;
        assert_eq!(
            turn,
            Some(TerminalTurn {
                text: "Ran the suite; two tests still fail.".into(),
                used_tools: true,
            })
        );
    }

    #[tokio::test]
    async fn the_tools_of_an_earlier_turn_do_not_count() {
        let turn = turn_of(&[
            assistant("", true),
            tool_result(),
            user("[Goal, turn 9] Keep working toward the goal"),
            assistant("Still waiting on both jobs.", false),
        ])
        .await;
        assert_eq!(turn.map(|turn| turn.used_tools), Some(false));
    }

    #[tokio::test]
    async fn a_message_sent_to_a_running_turn_does_not_cut_it() {
        let PersistedMessage::User { content, .. } = user("try the other branch") else {
            panic!("expected a user message");
        };
        let turn = turn_of(&[
            user("[Goal, turn 10] Keep working toward the goal"),
            assistant("", true),
            tool_result(),
            PersistedMessage::User {
                content,
                created_at: None,
                audio: None,
                documents: None,
                channel: None,
                seq: None,
                run_id: None,
                steered: true,
                origin: None,
            },
            assistant("Both jobs are still in progress.", false),
        ])
        .await;
        assert_eq!(turn.map(|turn| turn.used_tools), Some(true));
    }

    #[tokio::test]
    async fn a_turn_without_text_is_not_judged() {
        assert_eq!(turn_of(&[]).await, None);
        assert_eq!(
            turn_of(&[user("go on"), assistant("  ", false)]).await,
            None
        );
    }

    #[test]
    fn observe_and_reset_track_per_session() {
        let key = "stagnation-test-session";
        reset(key);
        let stuck = TerminalTurn {
            text: "Both jobs are still in progress.".into(),
            used_tools: false,
        };
        assert_eq!(observe(key, 2, 90, &stuck), TurnProgress::Progressing);
        assert_eq!(observe(key, 2, 90, &stuck), TurnProgress::JustStagnated);
        // A fresh start clears the window.
        reset(key);
        assert_eq!(observe(key, 2, 90, &stuck), TurnProgress::Progressing);
        reset(key);
    }
}
