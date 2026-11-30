use {super::*, serde_json::json};

const HOUR_MS: i64 = 3_600_000;

fn turn(params: Value, steering: bool, queued_at_ms: i64) -> QueuedTurn {
    QueuedTurn {
        params,
        steering,
        queued_at_ms,
    }
}

fn steered_in_history(seq: u64, created_at: i64) -> Value {
    json!({"role": "user", "content": "shorter", "seq": seq, "steered": true, "created_at": created_at})
}

#[test]
fn recent_turns_are_replayed_and_old_ones_expire() {
    let now = 10 * HOUR_MS;
    let recent = turn(json!({"text": "hi"}), false, now - HOUR_MS / 2);
    let old = turn(json!({"text": "hi"}), false, now - 2 * HOUR_MS);
    assert_eq!(fate(&recent, &[], now, HOUR_MS), Fate::Replay);
    assert_eq!(fate(&old, &[], now, HOUR_MS), Fate::Expired);
}

#[test]
fn a_steering_message_the_run_used_is_not_replayed() {
    let now = 10 * HOUR_MS;
    let queued_at = now - 1_000;
    let steering = turn(json!({"text": "shorter", "_seq": 7}), true, queued_at);
    let history = [steered_in_history(7, queued_at + 10)];
    assert_eq!(fate(&steering, &history, now, HOUR_MS), Fate::Used);
}

#[test]
fn an_unused_steering_message_is_replayed() {
    let now = 10 * HOUR_MS;
    let queued_at = now - 1_000;
    let steering = turn(json!({"text": "shorter", "_seq": 7}), true, queued_at);
    // Same seq from an earlier page load, saved before this turn was queued.
    let older_page = [steered_in_history(7, queued_at - 60_000)];
    assert_eq!(fate(&steering, &older_page, now, HOUR_MS), Fate::Replay);
    // Another seq, or a queued message that was not handed to the run.
    let other_seq = [steered_in_history(8, queued_at + 10)];
    assert_eq!(fate(&steering, &other_seq, now, HOUR_MS), Fate::Replay);
    let plain = turn(json!({"text": "shorter", "_seq": 7}), false, queued_at);
    let used = [steered_in_history(7, queued_at + 10)];
    assert_eq!(fate(&plain, &used, now, HOUR_MS), Fate::Replay);
}

#[test]
fn the_expired_notice_quotes_the_message() {
    let notice = expired_notice(&json!({"message": "line one\nline two"}));
    assert!(notice.contains("too old to answer"));
    assert!(notice.ends_with("> line one\n> line two"));

    let from_content = expired_notice(&json!({"content": [
        {"type": "image_url", "image_url": {"url": "data:"}},
        {"type": "text", "text": "look at this"}
    ]}));
    assert!(from_content.ends_with("> look at this"));

    let long = expired_notice(&json!({"text": "x".repeat(500)}));
    assert!(long.ends_with('…'));
    assert_eq!(long.matches('x').count(), PREVIEW_CHARS);

    assert!(!expired_notice(&json!({})).contains('>'));
}
