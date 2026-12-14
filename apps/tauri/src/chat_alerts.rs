//! Which daemon events become native notifications, and what they say.
//!
//! Pure: the event watcher feeds it frames and window state, and shows what
//! comes back.

use antre_client::protocol::{
    EventFrame,
    chat_event::{ChatEvent, ChatEventKind},
    client_api::{ExecApprovalRequest, events},
};

/// Longest command that can be approved from the notification itself: the
/// whole command must fit in the notification body the user reads.
const APPROVABLE_COMMAND_CHARS: usize = 80;
const BODY_CHARS: usize = 160;

/// An event worth a notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Alert {
    ReplyFinished {
        session_key: String,
        text: String,
    },
    ApprovalRequested {
        request_id: String,
        command: String,
        session_key: Option<String>,
    },
}

/// What a notification shows and what a click on it does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub title: String,
    pub body: String,
    /// The session a click opens.
    pub session_key: Option<String>,
    /// Set when the notification offers "Approve": the request it resolves.
    pub approve: Option<String>,
}

/// The alert an event carries, if any.
#[must_use]
pub fn classify(frame: &EventFrame) -> Option<Alert> {
    let payload = frame.payload.clone()?;
    match frame.event.as_str() {
        events::CHAT => {
            let event: ChatEvent = serde_json::from_value(payload).ok()?;
            let ChatEventKind::Final(done) = event.kind else {
                return None;
            };
            is_web_session(&event.session_key).then_some(Alert::ReplyFinished {
                session_key: event.session_key,
                text: done.text,
            })
        },
        events::EXEC_APPROVAL_REQUESTED => {
            let request: ExecApprovalRequest = serde_json::from_value(payload).ok()?;
            (!request.request_id.is_empty()).then_some(Alert::ApprovalRequested {
                request_id: request.request_id,
                command: request.command,
                session_key: request.session_key.filter(|key| !key.is_empty()),
            })
        },
        _ => None,
    }
}

/// Sessions the user chats in from the web UI. Channel sessions
/// (`telegram:…`) and cron runs finish on their own schedule; the web UI does
/// not toast them either.
#[must_use]
pub fn is_web_session(key: &str) -> bool {
    match key.split_once(':') {
        None => !key.is_empty(),
        Some((prefix, _)) => matches!(prefix, "session" | "web"),
    }
}

/// The notification for `alert`. `session_title` is the session's label when
/// it could be read.
#[must_use]
pub fn notice(alert: Alert, session_title: Option<&str>) -> Notice {
    match alert {
        Alert::ReplyFinished { session_key, text } => Notice {
            title: session_title
                .filter(|title| !title.trim().is_empty())
                .map_or_else(|| "Reply finished".to_owned(), str::to_owned),
            body: excerpt(&text).unwrap_or_else(|| "The agent finished its reply.".to_owned()),
            session_key: Some(session_key),
            approve: None,
        },
        Alert::ApprovalRequested {
            request_id,
            command,
            session_key,
        } => Notice {
            title: "Approval needed".to_owned(),
            body: excerpt(&command).map_or_else(
                || "The agent wants to run a command.".to_owned(),
                |c| format!("Run: {c}"),
            ),
            session_key,
            approve: approvable(&command).then_some(request_id),
        },
    }
}

/// Short single-line commands can be approved from the notification; longer
/// ones need the web UI, where the whole command is shown.
#[must_use]
pub fn approvable(command: &str) -> bool {
    let command = command.trim();
    !command.is_empty()
        && !command.contains(['\n', '\r'])
        && command.chars().count() <= APPROVABLE_COMMAND_CHARS
}

/// Whether to notify: not while the user is looking at the window, where the
/// web UI shows its own toasts and approval cards.
#[must_use]
pub fn should_notify(visible: bool, minimized: bool, focused: bool) -> bool {
    !(visible && !minimized && focused)
}

/// The web UI path of a session (`router.ts` `sessionPath`). `None` for a
/// key that could leave the `/chats/` prefix or needs escaping.
#[must_use]
pub fn session_path(key: &str) -> Option<String> {
    let safe = !key.is_empty()
        && !key.contains("..")
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_' | '.'));
    safe.then(|| format!("/chats/{}", key.replace(':', "/")))
}

/// The first line-collapsed `BODY_CHARS` characters of `text`.
fn excerpt(text: &str) -> Option<String> {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return None;
    }
    let mut chars = flat.chars();
    let mut out: String = chars.by_ref().take(BODY_CHARS).collect();
    if chars.next().is_some() {
        out.push('…');
    }
    Some(out)
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn frame(event: &str, payload: serde_json::Value) -> EventFrame {
        EventFrame::new(event, payload, 1)
    }

    fn final_frame(session_key: &str, text: &str) -> EventFrame {
        frame(
            "chat",
            json!({"sessionKey": session_key, "runId": "r1", "state": "final", "text": text}),
        )
    }

    #[test]
    fn a_final_reply_in_a_web_session_is_an_alert() {
        assert_eq!(
            classify(&final_frame("session:abc", "Done.")),
            Some(Alert::ReplyFinished {
                session_key: "session:abc".into(),
                text: "Done.".into(),
            })
        );
        assert!(classify(&final_frame("main", "ok")).is_some());
    }

    #[test]
    fn streaming_steps_and_other_sessions_are_not_alerts() {
        let delta = frame(
            "chat",
            json!({"sessionKey": "main", "state": "delta", "text": "Do"}),
        );
        assert_eq!(classify(&delta), None);
        assert_eq!(classify(&final_frame("telegram:bot:42", "hi")), None);
        assert_eq!(classify(&final_frame("cron:daily", "hi")), None);
        assert_eq!(classify(&final_frame("", "hi")), None);
        assert_eq!(classify(&frame("tick", json!({}))), None);
        assert_eq!(classify(&frame("chat", json!("not an object"))), None);
    }

    #[test]
    fn an_approval_request_is_an_alert() {
        let request = frame(
            "exec.approval.requested",
            json!({"requestId": "q1", "command": "ls -la", "sessionKey": "session:abc"}),
        );
        assert_eq!(
            classify(&request),
            Some(Alert::ApprovalRequested {
                request_id: "q1".into(),
                command: "ls -la".into(),
                session_key: Some("session:abc".into()),
            })
        );
        let no_id = frame("exec.approval.requested", json!({"command": "ls"}));
        assert_eq!(classify(&no_id), None);
    }

    #[test]
    fn reply_notice_uses_the_session_title_and_an_excerpt() {
        let alert = Alert::ReplyFinished {
            session_key: "session:abc".into(),
            text: "Line one\n\nline   two".into(),
        };
        let shown = notice(alert.clone(), Some("Taxes"));
        assert_eq!(shown.title, "Taxes");
        assert_eq!(shown.body, "Line one line two");
        assert_eq!(shown.session_key.as_deref(), Some("session:abc"));
        assert_eq!(shown.approve, None);
        assert_eq!(notice(alert, Some("  ")).title, "Reply finished");
    }

    #[test]
    fn long_replies_are_cut() {
        let shown = notice(
            Alert::ReplyFinished {
                session_key: "main".into(),
                text: "x".repeat(500),
            },
            None,
        );
        assert_eq!(shown.body.chars().count(), BODY_CHARS + 1);
        assert!(shown.body.ends_with('…'));
        let empty = notice(
            Alert::ReplyFinished {
                session_key: "main".into(),
                text: " ".into(),
            },
            None,
        );
        assert!(!empty.body.is_empty());
    }

    #[test]
    fn only_short_commands_offer_approve() {
        let alert = |command: &str| Alert::ApprovalRequested {
            request_id: "q1".into(),
            command: command.into(),
            session_key: None,
        };
        let short = notice(alert("git status"), None);
        assert_eq!(short.approve.as_deref(), Some("q1"));
        assert_eq!(short.body, "Run: git status");
        assert_eq!(notice(alert("a\nb"), None).approve, None);
        assert_eq!(notice(alert(&"y".repeat(81)), None).approve, None);
        assert_eq!(notice(alert(""), None).approve, None);
    }

    #[test]
    fn notifies_only_when_the_window_is_not_in_front() {
        assert!(!should_notify(true, false, true));
        assert!(should_notify(true, false, false));
        assert!(should_notify(false, false, false));
        assert!(should_notify(true, true, true));
    }

    #[test]
    fn session_paths_match_the_web_router() {
        assert_eq!(
            session_path("session:abc-1").as_deref(),
            Some("/chats/session/abc-1")
        );
        assert_eq!(session_path("main").as_deref(), Some("/chats/main"));
        assert_eq!(session_path(""), None);
        assert_eq!(session_path("a/../../x"), None);
        assert_eq!(session_path("x\"; alert(1)"), None);
    }
}
