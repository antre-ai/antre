use {
    super::*,
    crate::status_line::{SessionFacts, StatusLineInput, run_status_command},
};

/// Input tokens the latest assistant turn sent, cache included.
fn last_request_input_tokens(messages: &[serde_json::Value]) -> u64 {
    let Some(last) = messages
        .iter()
        .rev()
        .find(|message| message.get("role").and_then(|v| v.as_str()) == Some("assistant"))
    else {
        return 0;
    };
    let field = |name: &str| last.get(name).and_then(serde_json::Value::as_u64);
    field("requestInputTokens")
        .or_else(|| field("inputTokens"))
        .unwrap_or(0)
        + field("requestCacheReadTokens")
            .or_else(|| field("cacheReadTokens"))
            .unwrap_or(0)
        + field("requestCacheWriteTokens")
            .or_else(|| field("cacheWriteTokens"))
            .unwrap_or(0)
}

async fn session_facts(ctx: &MethodContext, session_key: &str) -> SessionFacts {
    let state = &ctx.state;
    let services = &state.services;
    let entry = match services.session_metadata.as_ref() {
        Some(meta) => meta.get(session_key).await,
        None => None,
    };
    let config = state.config();
    let mode_name = entry
        .as_ref()
        .and_then(|entry| entry.mode_id.as_deref())
        .and_then(|id| {
            config
                .modes
                .get_preset(id)
                .map(|mode| mode.name.clone().unwrap_or_else(|| id.to_string()))
        });
    let project_dir = match entry.as_ref().and_then(|entry| entry.project_id.clone()) {
        Some(id) => services
            .project
            .get(serde_json::json!({ "id": id }))
            .await
            .ok()
            .and_then(|project| {
                project
                    .get("directory")
                    .and_then(|dir| dir.as_str())
                    .map(String::from)
            }),
        None => None,
    };
    let messages = match services.session_store.as_ref() {
        Some(store) => store.read(session_key).await.unwrap_or_default(),
        None => Vec::new(),
    };
    let usage = services
        .usage
        .cost(serde_json::json!({ "sessionKey": session_key }))
        .await
        .unwrap_or_default();
    let tokens = |name: &str| {
        usage
            .get("tokens")
            .and_then(|tokens| tokens.get(name))
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(0)
    };
    let model = entry.as_ref().and_then(|entry| entry.model.clone());
    let context_window = match (
        model.as_deref(),
        state.inner.read().await.llm_providers.clone(),
    ) {
        (Some(model), Some(registry)) => registry
            .read()
            .await
            .get(model)
            .filter(|provider| provider.context_limits().window.is_some())
            .map(|provider| u64::from(provider.context_window())),
        _ => None,
    };
    let now_ms = u64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
        .unwrap_or_default();
    SessionFacts {
        session_key: session_key.to_string(),
        label: entry.as_ref().and_then(|entry| entry.label.clone()),
        model,
        mode_name,
        project_dir,
        fallback_dir: antre_config::data_dir().display().to_string(),
        created_at_ms: entry.as_ref().map_or(now_ms, |entry| entry.created_at),
        now_ms,
        total_cost_usd: usage
            .get("totalCost")
            .or_else(|| usage.get("total_cost"))
            .and_then(serde_json::Value::as_f64)
            .unwrap_or(0.0),
        total_input_tokens: tokens("input") + tokens("cacheRead") + tokens("cacheWrite"),
        total_output_tokens: tokens("output"),
        last_request_input_tokens: last_request_input_tokens(&messages),
        context_window,
    }
}

pub(super) fn register(reg: &mut MethodRegistry) {
    reg.register(
        "status_line.render",
        Box::new(|ctx| {
            Box::pin(async move {
                let config = ctx.state.config().status_line.clone();
                let Some(command) = config.command().map(String::from) else {
                    return Ok(serde_json::json!({ "enabled": false }));
                };
                let session_key = match ctx
                    .params
                    .get("sessionKey")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|key| !key.is_empty())
                {
                    Some(key) => key.to_string(),
                    None => active_session_key_for_ctx(&ctx)
                        .await
                        .unwrap_or_else(|| "main".to_string()),
                };
                let columns = ctx
                    .params
                    .get("columns")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|columns| u16::try_from(columns).ok());

                let facts = session_facts(&ctx, &session_key).await;
                let cwd = facts.project_dir.clone();
                let input = StatusLineInput::from_facts(facts, &ctx.state.version);
                let input = serde_json::to_string(&input).map_err(|error| {
                    ErrorShape::new(error_codes::UNAVAILABLE, error.to_string())
                })?;
                let rows = match run_status_command(
                    &command,
                    &input,
                    cwd.as_deref().map(Path::new),
                    columns,
                    std::time::Duration::from_millis(config.timeout_ms),
                )
                .await
                {
                    Ok(rows) => rows,
                    Err(error) => {
                        tracing::debug!(%error, "status line command produced no output");
                        Vec::new()
                    },
                };
                Ok(serde_json::json!({
                    "enabled": true,
                    "sessionKey": session_key,
                    "rows": rows,
                    "padding": config.padding,
                    "refreshIntervalSecs": config.refresh_interval_secs,
                }))
            })
        }),
    );
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn last_request_counts_cache_tokens_of_the_latest_reply() {
        let messages = vec![
            serde_json::json!({"role": "assistant", "inputTokens": 999}),
            serde_json::json!({"role": "assistant", "requestInputTokens": 100, "inputTokens": 5_000, "cacheReadTokens": 40, "requestCacheWriteTokens": 2}),
            serde_json::json!({"role": "user", "content": "next"}),
        ];
        assert_eq!(last_request_input_tokens(&messages), 142);
        assert_eq!(last_request_input_tokens(&[]), 0);
    }
}
