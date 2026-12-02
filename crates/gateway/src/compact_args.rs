//! `/compact [model] [instructions…]` (web `chat.compact` `args`, channel
//! `/compact`): resolve the model word against the model list.

use std::sync::Arc;

use crate::state::GatewayState;

/// Sets `model` / `instructions` in `params` from `args`. A failed model
/// listing keeps every word as instructions.
pub(crate) async fn apply(state: &Arc<GatewayState>, params: &mut serde_json::Value, args: &str) {
    let models = state.services.model.list().await.unwrap_or_default();
    let models = models.as_array().map_or(&[][..], Vec::as_slice);
    let split = antre_chat::model_query::split_compact_args(models, args);
    if let Some(model) = split.model {
        params["model"] = serde_json::json!(model);
    }
    if let Some(instructions) = split.instructions {
        params["instructions"] = serde_json::json!(instructions);
    }
}
