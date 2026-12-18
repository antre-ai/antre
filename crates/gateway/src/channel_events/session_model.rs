//! The model and account a channel message runs with: what the channel's
//! settings name, saved on the session with its first message.

use std::sync::Arc;

use {
    antre_channels::ChannelMessageMeta, antre_chat::params::SETTLED_ACCOUNT,
    antre_common::model_provider::leaves_provider, serde_json::Value,
};

use crate::{account_choice, state::GatewayState};

fn display_name<'a>(models: &'a [Value], model: &'a str) -> &'a str {
    models
        .iter()
        .find(|entry| entry.get("id").and_then(Value::as_str) == Some(model))
        .and_then(|entry| entry.get("displayName").and_then(Value::as_str))
        .unwrap_or(model)
}

/// Add the channel's model and account to the `chat.send` parameters. A new
/// session without a configured model gets the first registered one, as the
/// web UI always sends an explicit model.
pub(super) async fn apply(
    state: &Arc<GatewayState>,
    session_key: &str,
    meta: &ChannelMessageMeta,
    params: &mut Value,
) {
    let session = match &state.services.session_metadata {
        Some(metadata) => metadata.get(session_key).await,
        None => None,
    };
    let session_model = session.and_then(|entry| entry.model);
    if let Some(model) = &meta.model {
        params["model"] = serde_json::json!(model);
    }
    if let Some(session_model) = session_model {
        // On the same provider the session's own account stays, so that
        // `/model <model> <account>` is not undone by the next message.
        if leaves_provider(Some(&session_model), meta.model.as_deref()) {
            params[SETTLED_ACCOUNT] = serde_json::json!(meta.model_account);
        }
        return;
    }

    let listed = state.services.model.list().await.unwrap_or_default();
    let models = listed.as_array().map_or(&[][..], Vec::as_slice);
    let first = || {
        models
            .first()
            .and_then(|model| model.get("id").and_then(Value::as_str))
    };
    let Some(model) = meta.model.as_deref().or_else(first) else {
        return;
    };
    params["model"] = serde_json::json!(model);
    params[SETTLED_ACCOUNT] = serde_json::json!(meta.model_account);

    // An account deleted since stays in `params`, where the chat says so,
    // and the session starts on Automatic.
    let account = account_choice::id_to_store(
        state.llm_providers(),
        Some(model),
        meta.model_account.as_deref(),
    )
    .await
    .unwrap_or_default();
    let _ = state
        .services
        .session
        .patch(serde_json::json!({
            "key": session_key,
            "model": model,
            "accountId": account,
        }))
        .await;

    // Buffer model notification for the logbook instead of sending separately.
    let message = format!(
        "Using {}. Use /model to change.",
        display_name(models, model)
    );
    state.push_channel_status_log(session_key, message).await;
}
