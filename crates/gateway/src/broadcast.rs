use std::sync::Arc;

use {
    antre_protocol::{EventFrame, StateVersion, scopes},
    tracing::{trace, warn},
};

use crate::state::GatewayState;

// ── Broadcaster ──────────────────────────────────────────────────────────────

/// Lock-free broadcast state: the sequence counter.
///
/// Phase 1 of broadcaster decoupling — owns only fields that never participate
/// in the `GatewayInner` RwLock. Client registry remains in `GatewayInner`
/// to preserve atomic compound operations.
pub struct Broadcaster {
    /// Monotonically increasing sequence counter for broadcast events.
    seq: std::sync::atomic::AtomicU64,
}

impl Default for Broadcaster {
    fn default() -> Self {
        Self::new()
    }
}

impl Broadcaster {
    /// Create a new Broadcaster with sequence starting at 0.
    pub fn new() -> Self {
        Self {
            seq: std::sync::atomic::AtomicU64::new(0),
        }
    }

    /// Return the next sequence number.
    #[must_use]
    pub fn next_seq(&self) -> u64 {
        self.seq.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1
    }
}

// ── Scope guards ─────────────────────────────────────────────────────────────

/// The scope a client needs to receive this event, if it needs a specific one.
#[must_use]
fn event_scope(event: &str) -> Option<&'static str> {
    match event {
        "exec.approval.requested"
        | "exec.approval.resolved"
        | "mcp.elicitation.requested"
        | "mcp.elicitation.resolved" => Some(scopes::APPROVALS),
        "device.pair.requested"
        | "device.pair.resolved"
        | "node.pair.requested"
        | "node.pair.resolved" => Some(scopes::PAIRING),
        _ => None,
    }
}

// ── Broadcast options ────────────────────────────────────────────────────────

#[derive(Default)]
pub struct BroadcastOpts {
    pub drop_if_slow: bool,
    pub state_version: Option<StateVersion>,
    /// A scope the client needs besides the one of the event name, for an
    /// event whose audience depends on what it carries.
    pub scope: Option<&'static str>,
    /// Stream group ID for chunked delivery (v4).
    pub stream: Option<String>,
    /// End-of-stream marker (v4).
    pub done: bool,
    /// Logical channel for multiplexing (v4).
    pub channel: Option<String>,
}

// ── Broadcast ───────────────────────────────────────────────────────────────

/// Broadcast events to all connected WebSocket clients, respecting scope
/// guards and dropping/closing slow consumers.
pub async fn broadcast(
    state: &Arc<GatewayState>,
    event: &str,
    payload: serde_json::Value,
    opts: BroadcastOpts,
) {
    // Session rows follow chat and git events; they go out after the event.
    // Text deltas only ever come inside a turn already marked running.
    let followed = match event {
        "chat" => (payload.get("state").and_then(serde_json::Value::as_str) != Some("delta"))
            .then(|| payload.clone()),
        "git" => Some(payload.clone()),
        _ => None,
    };
    send_event(state, event, payload, opts).await;
    if let Some(payload) = followed {
        crate::session_rows::observe(state, event, &payload).await;
    }
}

/// [`broadcast`] without the session rows following it, for the events the
/// rows send themselves.
pub(crate) async fn send_event(
    state: &Arc<GatewayState>,
    event: &str,
    payload: serde_json::Value,
    opts: BroadcastOpts,
) {
    let seq = state.broadcaster.next_seq();
    let stream = opts.stream.clone();
    let done = opts.done.then_some(true);
    let channel = opts.channel.clone();
    let frame = EventFrame {
        r#type: "event".into(),
        event: event.into(),
        payload: Some(payload),
        seq: Some(seq),
        state_version: opts.state_version,
        stream,
        done,
        channel,
    };
    let json = match serde_json::to_string(&frame) {
        Ok(j) => j,
        Err(e) => {
            warn!("failed to serialize broadcast event: {e}");
            return;
        },
    };

    let required_scopes = [event_scope(event), opts.scope];

    let registry = state.client_registry.read().await;
    trace!(
        event,
        seq,
        clients = registry.clients.len(),
        "broadcasting event"
    );
    for client in registry.clients.values() {
        // Check scope guard: if the event requires a scope, verify the client has it.
        if required_scopes
            .iter()
            .flatten()
            .any(|required| !client.has_scope(required))
        {
            continue;
        }

        // Subscription filter (v4): skip clients not subscribed to this event.
        if !client.is_subscribed_to(event) {
            continue;
        }

        if let Some(session_key) = client.session_filter.as_deref()
            && frame
                .payload
                .as_ref()
                .and_then(|payload| payload.get("sessionKey"))
                .and_then(serde_json::Value::as_str)
                != Some(session_key)
        {
            continue;
        }

        if let Some(states) = client.payload_state_filter.as_ref()
            && !frame
                .payload
                .as_ref()
                .and_then(|payload| payload.get("state"))
                .and_then(serde_json::Value::as_str)
                .is_some_and(|state| states.contains(state))
        {
            continue;
        }

        // Channel filter (v4): if event is scoped to a channel, skip clients
        // that haven't joined it.
        if let Some(ref ch) = opts.channel
            && !client.is_in_channel(ch)
        {
            continue;
        }

        if !client.send(&json) && opts.drop_if_slow {
            // Channel full or closed — skip silently when drop_if_slow.
            continue;
        }
    }
}

/// Broadcast a tick event with the current timestamp and memory stats.
fn tick_mem_payload(
    process_memory_bytes: u64,
    local_llama_cpp_bytes: u64,
    system_available_bytes: u64,
    system_total_bytes: u64,
) -> serde_json::Value {
    let mut mem = serde_json::Map::new();
    mem.insert(
        "process".to_string(),
        serde_json::json!(process_memory_bytes),
    );
    mem.insert(
        "available".to_string(),
        serde_json::json!(system_available_bytes),
    );
    mem.insert("total".to_string(), serde_json::json!(system_total_bytes));
    if local_llama_cpp_bytes > 0 {
        mem.insert(
            "localLlamaCpp".to_string(),
            serde_json::json!(local_llama_cpp_bytes),
        );
    }
    serde_json::Value::Object(mem)
}

pub async fn broadcast_tick(
    state: &Arc<GatewayState>,
    process_memory_bytes: u64,
    local_llama_cpp_bytes: u64,
    system_available_bytes: u64,
    system_total_bytes: u64,
) {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let mem = tick_mem_payload(
        process_memory_bytes,
        local_llama_cpp_bytes,
        system_available_bytes,
        system_total_bytes,
    );

    broadcast(
        state,
        "tick",
        serde_json::json!({
            "ts": ts,
            "mem": mem
        }),
        BroadcastOpts {
            drop_if_slow: true,
            ..Default::default()
        },
    )
    .await;
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::tick_mem_payload;

    #[test]
    fn tick_mem_payload_omits_llama_cpp_when_zero() {
        let payload = tick_mem_payload(1, 0, 2, 3);
        assert_eq!(payload.get("process").and_then(|v| v.as_u64()), Some(1));
        assert_eq!(payload.get("available").and_then(|v| v.as_u64()), Some(2));
        assert_eq!(payload.get("total").and_then(|v| v.as_u64()), Some(3));
        assert!(payload.get("localLlamaCpp").is_none());
    }

    #[test]
    fn tick_mem_payload_includes_llama_cpp_when_positive() {
        let payload = tick_mem_payload(1, 4, 2, 3);
        assert_eq!(
            payload.get("localLlamaCpp").and_then(|v| v.as_u64()),
            Some(4)
        );
    }
}

#[cfg(test)]
mod event_scope_tests {
    use super::{event_scope, scopes};

    #[test]
    fn approvals_and_pairings_need_their_own_scope() {
        for event in [
            "exec.approval.requested",
            "exec.approval.resolved",
            "mcp.elicitation.requested",
            "mcp.elicitation.resolved",
        ] {
            assert_eq!(event_scope(event), Some(scopes::APPROVALS), "{event}");
        }
        for event in [
            "device.pair.requested",
            "device.pair.resolved",
            "node.pair.requested",
            "node.pair.resolved",
        ] {
            assert_eq!(event_scope(event), Some(scopes::PAIRING), "{event}");
        }
        for event in ["session", "chat", "tick", "presence"] {
            assert_eq!(event_scope(event), None, "{event}");
        }
    }
}

#[cfg(test)]
mod broadcaster_tests {
    use super::Broadcaster;

    #[test]
    fn new_starts_at_zero() {
        let b = Broadcaster::new();
        assert_eq!(b.next_seq(), 1);
    }

    #[test]
    fn next_seq_is_strictly_monotonic() {
        let b = Broadcaster::new();
        let mut prev = 0;
        for _ in 0..100 {
            let seq = b.next_seq();
            assert!(seq > prev, "seq {seq} is not > prev {prev}");
            prev = seq;
        }
        assert_eq!(prev, 100);
    }
}
