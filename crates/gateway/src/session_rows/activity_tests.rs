#![allow(clippy::unwrap_used)]

use serde_json::json;

use super::*;

fn apply(tracker: &ActivityTracker, payload: Value) -> Option<Activity> {
    tracker.apply("s1", &classify(&payload).unwrap())
}

#[test]
fn a_turn_shows_its_tool_then_ends_idle() {
    let tracker = ActivityTracker::default();
    let running = apply(&tracker, json!({ "state": "thinking" })).unwrap();
    assert!(running.running);
    let tool = apply(
        &tracker,
        json!({
            "state": "tool_call_start",
            "toolName": "exec",
            "arguments": { "command": "cargo test\n--all" },
        }),
    )
    .unwrap();
    assert_eq!(
        tool.tool,
        Some(ToolActivity {
            name: "exec".into(),
            detail: Some("cargo test".into()),
            args: Map::from_iter([("command".to_string(), json!("cargo test"))]),
        })
    );
    // Deltas while the tool runs change nothing: no event goes out.
    assert!(apply(&tracker, json!({ "state": "delta", "text": "x" })).is_none());
    let ended = apply(&tracker, json!({ "state": "tool_call_end" })).unwrap();
    assert!(ended.running && ended.tool.is_none());
    let done = apply(&tracker, json!({ "state": "final", "text": "done" })).unwrap();
    assert!(done.is_idle());
    assert!(tracker.snapshot().is_empty());
}

#[test]
fn an_error_stays_until_the_next_turn_succeeds() {
    let tracker = ActivityTracker::default();
    apply(&tracker, json!({ "state": "thinking" }));
    let failed = apply(
        &tracker,
        json!({
            "state": "error",
            "error": { "title": "Quota exceeded", "detail": "a very long explanation" },
        }),
    )
    .unwrap();
    assert_eq!(failed.error.as_deref(), Some("Quota exceeded"));
    assert!(!failed.running);
    assert_eq!(tracker.get("s1").error.as_deref(), Some("Quota exceeded"));

    let retry = apply(&tracker, json!({ "state": "thinking" })).unwrap();
    assert!(retry.error.is_none(), "a new turn clears the error");
    apply(&tracker, json!({ "state": "error", "error": "boom" }));
    let fixed = apply(&tracker, json!({ "state": "final", "text": "ok" })).unwrap();
    assert!(fixed.is_idle(), "a reply clears it");
    assert!(tracker.get("s1").is_idle());
}

#[test]
fn clearing_or_aborting_resets_the_session() {
    let tracker = ActivityTracker::default();
    apply(
        &tracker,
        json!({ "state": "error", "message": "provider down" }),
    );
    assert_eq!(tracker.get("s1").error.as_deref(), Some("provider down"));
    assert!(
        apply(&tracker, json!({ "state": "session_cleared" }))
            .unwrap()
            .is_idle()
    );
    apply(&tracker, json!({ "state": "running" }));
    assert!(
        apply(&tracker, json!({ "state": "aborted" }))
            .unwrap()
            .is_idle()
    );
}

#[test]
fn events_without_activity_are_ignored() {
    assert!(classify(&json!({ "state": "notice" })).is_none());
    assert!(classify(&json!({ "state": "queued" })).is_none());
    assert!(classify(&json!({})).is_none());
}

#[test]
fn replies_say_whether_there_is_anything_to_read() {
    assert_eq!(
        classify(&json!({ "state": "final", "text": "  " })),
        Some(ChatSignal::Replied { visible: false })
    );
    assert_eq!(
        classify(&json!({ "state": "final", "audio": "a.ogg" })),
        Some(ChatSignal::Replied { visible: true })
    );
}

#[test]
fn reasons_and_details_are_short_single_lines() {
    let long = "x".repeat(200);
    let Some(ChatSignal::Failed(reason)) = classify(&json!({ "state": "error", "error": long }))
    else {
        panic!("expected a failure");
    };
    assert_eq!(reason.chars().count(), SHORT);
    assert!(reason.ends_with('…'));

    let Some(ChatSignal::ToolStarted(tool)) = classify(&json!({
        "state": "tool_call_start",
        "toolName": "web_fetch",
        "arguments": { "url": "https://example.com", "other": 1 },
    })) else {
        panic!("expected a tool");
    };
    assert_eq!(tool.detail.as_deref(), Some("https://example.com"));
    let Some(ChatSignal::ToolStarted(bare)) =
        classify(&json!({ "state": "tool_call_start", "toolName": "memory_list" }))
    else {
        panic!("expected a tool");
    };
    assert!(bare.detail.is_none());
}

#[test]
fn a_tool_keeps_the_short_texts_that_name_its_call() {
    let path = format!("/{}/main.rs", "src/".repeat(60));
    let Some(ChatSignal::ToolStarted(tool)) = classify(&json!({
        "state": "tool_call_start",
        "toolName": "mcp_add",
        "arguments": {
            "command": "npx",
            "name": " github ",
            "path": path,
            "timeout": 30,
            "enabled": true,
            "args": ["-y", "server"],
            "env": { "TOKEN": "secret" },
            "job": { "name": "Morning report", "prompt": "Write it" },
        },
    })) else {
        panic!("expected a tool");
    };
    assert_eq!(tool.detail.as_deref(), Some("npx"));
    assert_eq!(tool.args["name"], "github");
    assert_eq!(tool.args["timeout"], 30);
    assert_eq!(tool.args["job"], json!({ "name": "Morning report" }));
    assert_eq!(
        tool.args["path"].as_str().unwrap().chars().count(),
        ARGUMENT
    );
    for left_out in ["enabled", "args", "env"] {
        assert!(!tool.args.contains_key(left_out), "{left_out}");
    }
}

#[test]
fn arguments_that_are_one_text_have_no_names() {
    let Some(ChatSignal::ToolStarted(tool)) = classify(&json!({
        "state": "tool_call_start",
        "toolName": "shell",
        "arguments": "ls -la",
    })) else {
        panic!("expected a tool");
    };
    assert_eq!(tool.detail.as_deref(), Some("ls -la"));
    assert!(tool.args.is_empty());
}
