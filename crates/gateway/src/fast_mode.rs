//! Per-session fast mode: priority processing on providers that offer it
//! (`/fast`, the composer toggle, `chat.fast_mode`). Kept in memory.

use std::sync::Arc;

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    state::GatewayState,
};

/// Turn fast mode on or off for a session and tell every client.
pub(crate) async fn set(state: &Arc<GatewayState>, session_key: &str, enabled: bool) {
    state.set_fast_mode(session_key, enabled).await;
    broadcast(
        state,
        "session",
        serde_json::json!({
            "kind": "patched",
            "sessionKey": session_key,
            "fastMode": enabled,
        }),
        BroadcastOpts {
            drop_if_slow: true,
            ..Default::default()
        },
    )
    .await;
}
