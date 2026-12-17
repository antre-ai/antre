//! Per-session message queue edits (cancel all, cancel one, promote one)
//! and the view of a queue the web UI restores after a reload.

use std::collections::HashMap;

use serde_json::Value;

use super::types::{QueuedMessage, SessionMessageQueue};

pub(in crate::service) fn cancel_queued_messages(
    queues: &mut HashMap<String, SessionMessageQueue>,
    session_key: &str,
) -> Vec<QueuedMessage> {
    let Some(queue) = queues.get_mut(session_key) else {
        return Vec::new();
    };
    let removed = queue.messages.drain(..).collect();
    if queue.is_idle() {
        queues.remove(session_key);
    }
    removed
}

fn client_seq(message: &QueuedMessage) -> Option<u64> {
    message.params.get("_seq").and_then(Value::as_u64)
}

/// Remove the queued message the client sent with `seq` (its `_seq` param).
/// A page reloaded before the client kept its numbering past the queue could
/// reuse a `seq`; the newest message is the one the client shows.
pub(in crate::service) fn cancel_one_queued_message(
    queues: &mut HashMap<String, SessionMessageQueue>,
    session_key: &str,
    seq: u64,
) -> Option<QueuedMessage> {
    let queue = queues.get_mut(session_key)?;
    let position = queue
        .messages
        .iter()
        .rposition(|message| client_seq(message) == Some(seq))?;
    let removed = queue.messages.remove(position);
    if queue.is_idle() {
        queues.remove(session_key);
    }
    removed
}

/// Move the queued message `seq` to the front of its session's queue.
pub(in crate::service) fn promote_queued_message(
    queues: &mut HashMap<String, SessionMessageQueue>,
    session_key: &str,
    seq: u64,
) -> bool {
    let Some(message) = cancel_one_queued_message(queues, session_key, seq) else {
        return false;
    };
    queues
        .entry(session_key.to_string())
        .or_default()
        .messages
        .push_front(message);
    true
}

/// Move the queued message `seq` to the session's steering list.
pub(in crate::service) fn start_steering(
    queues: &mut HashMap<String, SessionMessageQueue>,
    session_key: &str,
    seq: u64,
) -> Option<QueuedMessage> {
    let message = cancel_one_queued_message(queues, session_key, seq)?;
    queues
        .entry(session_key.to_string())
        .or_default()
        .steering
        .push(message.clone());
    Some(message)
}

fn queued_text(params: &Value) -> String {
    if let Some(text) = params
        .get("text")
        .or_else(|| params.get("message"))
        .and_then(Value::as_str)
    {
        return text.to_string();
    }
    params
        .get("content")
        .and_then(Value::as_array)
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

/// Take back the message `seq` handed to the running reply.
pub(in crate::service) fn withdraw_steering(
    queues: &mut HashMap<String, SessionMessageQueue>,
    session_key: &str,
    seq: u64,
) -> Option<QueuedMessage> {
    let queue = queues.get_mut(session_key)?;
    let position = queue
        .steering
        .iter()
        .rposition(|message| client_seq(message) == Some(seq))?;
    let removed = queue.steering.remove(position);
    if queue.is_idle() {
        queues.remove(session_key);
    }
    Some(removed)
}

/// The session's waiting messages, oldest first: those handed to the running
/// reply, then the queue. Messages the reply already read (`applied`) are in
/// the conversation, so they are left out.
pub(in crate::service) fn queued_view(
    queue: Option<&SessionMessageQueue>,
    applied: &[u64],
) -> Vec<Value> {
    let Some(queue) = queue else {
        return Vec::new();
    };
    let steering = queue
        .steering
        .iter()
        .filter(|message| client_seq(message).is_none_or(|seq| !applied.contains(&seq)))
        .map(|message| (message, true));
    let waiting = queue.messages.iter().map(|message| (message, false));
    steering
        .chain(waiting)
        .map(|(message, steering)| {
            serde_json::json!({
                "seq": client_seq(message),
                "text": queued_text(&message.params),
                "steering": steering,
                "queuedAtMs": message.queued_at_ms,
            })
        })
        .collect()
}

/// The run ended: put the steering messages it did not inject back at the
/// front of the queue, in their order, and return their sequence numbers.
pub(in crate::service) fn return_unapplied_steering(
    queues: &mut HashMap<String, SessionMessageQueue>,
    session_key: &str,
    applied: &[u64],
) -> Vec<u64> {
    let Some(queue) = queues.get_mut(session_key) else {
        return Vec::new();
    };
    let returned: Vec<QueuedMessage> = std::mem::take(&mut queue.steering)
        .into_iter()
        .filter(|message| client_seq(message).is_none_or(|seq| !applied.contains(&seq)))
        .collect();
    let seqs = returned.iter().filter_map(client_seq).collect();
    for message in returned.into_iter().rev() {
        queue.messages.push_front(message);
    }
    if queue.is_idle() {
        queues.remove(session_key);
    }
    seqs
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    #[test]
    fn cancellation_keeps_in_progress_replay_reserved() {
        let mut queues = HashMap::from([("s".to_string(), SessionMessageQueue {
            messages: [QueuedMessage::new(json!({"text": "cancel"}))]
                .into_iter()
                .collect(),
            draining: true,
            steering: Vec::new(),
            ..Default::default()
        })]);
        let removed = cancel_queued_messages(&mut queues, "s");
        assert_eq!(removed.len(), 1);
        assert!(queues["s"].draining);
        assert!(queues["s"].messages.is_empty());
    }

    #[test]
    fn cancelling_one_queued_message_keeps_the_others() {
        let mut queues = HashMap::from([("s".to_string(), SessionMessageQueue {
            messages: [1, 2, 3]
                .into_iter()
                .map(|seq| QueuedMessage::new(json!({"text": format!("m{seq}"), "_seq": seq})))
                .collect(),
            draining: false,
            steering: Vec::new(),
            ..Default::default()
        })]);
        let removed = cancel_one_queued_message(&mut queues, "s", 2).unwrap();
        assert_eq!(removed.params["text"], "m2");
        let left: Vec<u64> = queues["s"]
            .messages
            .iter()
            .filter_map(|m| m.params["_seq"].as_u64())
            .collect();
        assert_eq!(left, vec![1, 3]);
        assert!(cancel_one_queued_message(&mut queues, "s", 9).is_none());
        cancel_one_queued_message(&mut queues, "s", 1).unwrap();
        cancel_one_queued_message(&mut queues, "s", 3).unwrap();
        assert!(!queues.contains_key("s"));
    }

    #[test]
    fn promoting_a_queued_message_moves_it_first() {
        let mut queues = HashMap::from([("s".to_string(), SessionMessageQueue {
            messages: [1, 2, 3]
                .into_iter()
                .map(|seq| QueuedMessage::new(json!({"_seq": seq})))
                .collect(),
            draining: false,
            steering: Vec::new(),
            ..Default::default()
        })]);
        assert!(promote_queued_message(&mut queues, "s", 3));
        let order: Vec<u64> = queues["s"]
            .messages
            .iter()
            .filter_map(|m| m.params["_seq"].as_u64())
            .collect();
        assert_eq!(order, vec![3, 1, 2]);
        assert!(!promote_queued_message(&mut queues, "s", 7));
    }

    fn queue_of(seqs: &[u64]) -> HashMap<String, SessionMessageQueue> {
        HashMap::from([("s".to_string(), SessionMessageQueue {
            messages: seqs
                .iter()
                .map(|seq| QueuedMessage::new(json!({"text": format!("m{seq}"), "_seq": seq})))
                .collect(),
            draining: false,
            steering: Vec::new(),
            ..Default::default()
        })])
    }

    fn order(queues: &HashMap<String, SessionMessageQueue>) -> Vec<u64> {
        queues["s"].messages.iter().filter_map(client_seq).collect()
    }

    #[test]
    fn steering_keeps_the_session_queue_alive_until_the_run_ends() {
        let mut queues = queue_of(&[1]);
        let message = start_steering(&mut queues, "s", 1).unwrap();
        assert_eq!(message.params["text"], "m1");
        assert!(queues["s"].messages.is_empty());
        assert_eq!(queues["s"].steering.len(), 1);
        assert!(start_steering(&mut queues, "s", 1).is_none());

        assert!(cancel_queued_messages(&mut queues, "s").is_empty());
        assert_eq!(queues["s"].steering.len(), 1);

        assert_eq!(
            return_unapplied_steering(&mut queues, "s", &[1]),
            Vec::<u64>::new()
        );
        assert!(!queues.contains_key("s"));
    }

    #[test]
    fn unapplied_steering_returns_to_the_front_in_order() {
        let mut queues = queue_of(&[1, 2, 3, 4]);
        start_steering(&mut queues, "s", 2).unwrap();
        start_steering(&mut queues, "s", 3).unwrap();
        start_steering(&mut queues, "s", 4).unwrap();

        assert_eq!(return_unapplied_steering(&mut queues, "s", &[3]), vec![
            2, 4
        ]);
        assert_eq!(order(&queues), vec![2, 4, 1]);
        assert!(queues["s"].steering.is_empty());
        assert!(return_unapplied_steering(&mut queues, "other", &[]).is_empty());
    }

    #[test]
    fn the_newest_message_with_a_reused_seq_is_cancelled() {
        let mut queues = HashMap::from([("s".to_string(), SessionMessageQueue {
            messages: [
                QueuedMessage::new(serde_json::json!({"text": "before reload", "_seq": 1})),
                QueuedMessage::new(serde_json::json!({"text": "after reload", "_seq": 1})),
            ]
            .into_iter()
            .collect(),
            ..Default::default()
        })]);
        let removed = cancel_one_queued_message(&mut queues, "s", 1).unwrap();
        assert_eq!(removed.params["text"], "after reload");
        assert_eq!(queues["s"].messages[0].params["text"], "before reload");
    }

    #[test]
    fn the_queue_view_lists_steering_then_waiting_messages() {
        let queue = SessionMessageQueue {
            messages: [
                QueuedMessage::new(serde_json::json!({"text": "plain", "_seq": 3})),
                QueuedMessage::new(serde_json::json!({"content": [
                    {"type": "text", "text": "with image"},
                    {"type": "image_url", "image_url": {"url": "data:"}}
                ]})),
            ]
            .into_iter()
            .collect(),
            steering: vec![QueuedMessage::new(
                serde_json::json!({"message": "steer", "_seq": 2}),
            )],
            ..Default::default()
        };
        let view = queued_view(Some(&queue), &[]);
        let texts: Vec<&str> = view.iter().filter_map(|m| m["text"].as_str()).collect();
        assert_eq!(texts, ["steer", "plain", "with image"]);
        assert_eq!(view[0]["steering"], true);
        assert_eq!(view[1]["seq"], 3);
        assert!(view[2]["seq"].is_null());
        assert!(queued_view(None, &[]).is_empty());

        let view = queued_view(Some(&queue), &[2]);
        let texts: Vec<&str> = view.iter().filter_map(|m| m["text"].as_str()).collect();
        assert_eq!(texts, ["plain", "with image"]);
    }

    #[test]
    fn a_steering_message_can_be_withdrawn() {
        let mut queues = queue_of(&[1, 2]);
        start_steering(&mut queues, "s", 1).unwrap();
        assert!(withdraw_steering(&mut queues, "s", 2).is_none());
        assert_eq!(
            withdraw_steering(&mut queues, "s", 1).unwrap().params["text"],
            "m1"
        );
        assert!(queues["s"].steering.is_empty());
        assert_eq!(queues["s"].messages.len(), 1);

        start_steering(&mut queues, "s", 2).unwrap();
        withdraw_steering(&mut queues, "s", 2).unwrap();
        assert!(!queues.contains_key("s"));
        assert!(withdraw_steering(&mut queues, "other", 1).is_none());
    }
}
