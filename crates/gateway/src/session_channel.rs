//! Short notices to the channel a session is bound to.

use std::sync::Arc;

use tracing::debug;

use crate::state::GatewayState;

/// Send a notice to the channel the session is bound to, through the delivery
/// outbox. Callers may run inside the session's turn, so this never waits for
/// the session. Does nothing for a session without a channel.
pub(crate) async fn send_notice(state: &Arc<GatewayState>, session_key: &str, text: &str) {
    let Some(metadata) = state.services.session_metadata.as_ref() else {
        return;
    };
    let Some(target) = metadata
        .get(session_key)
        .await
        .and_then(|entry| entry.channel_binding)
        .and_then(|binding| {
            serde_json::from_str::<antre_channels::ChannelReplyTarget>(&binding).ok()
        })
    else {
        return;
    };
    let Some(outbox) = state.delivery_outbox.get() else {
        debug!(
            session = session_key,
            "no delivery outbox; notice kept in the web UI only"
        );
        return;
    };
    outbox
        .submit(antre_delivery::NewDelivery {
            session_key: session_key.to_string(),
            run_id: None,
            kind: antre_delivery::DeliveryKind::Notice,
            target,
            body: antre_delivery::DeliveryBody::text(text),
            reply_to: None,
        })
        .await;
}
