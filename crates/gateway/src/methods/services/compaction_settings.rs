//! `memory.compaction.*`: the compaction settings card of the Memory settings
//! tab (`[auxiliary] compaction`, `chat.compaction.instructions` and
//! `max_context_tokens`).

use antre_protocol::{ErrorShape, error_codes};

use {
    super::MethodRegistry,
    crate::account_choice::{FileChoice, slug_to_write},
};

fn settings(config: &antre_config::AntreConfig) -> serde_json::Value {
    serde_json::json!({
        "model": config.auxiliary.compaction,
        "account": config.auxiliary.compaction_account,
        // What an agent without its own model inherits.
        "effectiveModel": config
            .auxiliary
            .compaction
            .as_ref()
            .or(config.chat.compaction.summary_model.as_ref()),
        "instructions": config.chat.compaction.instructions,
        "maxContextTokens": config.chat.compaction.max_context_tokens,
    })
}

/// `Some(None)` clears the setting, `None` leaves it as it is.
fn optional_text(params: &serde_json::Value, key: &str) -> Option<Option<String>> {
    let value = params.get(key)?;
    Some(
        value
            .as_str()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string),
    )
}

pub(super) fn register(reg: &mut MethodRegistry) {
    reg.register(
        "memory.compaction.get",
        Box::new(|_ctx| Box::pin(async move { Ok(settings(&antre_config::discover_and_load())) })),
    );

    reg.register(
        "memory.compaction.update",
        Box::new(|ctx| {
            Box::pin(async move {
                let model = optional_text(&ctx.params, "model");
                let account = optional_text(&ctx.params, "account");
                let before = antre_config::discover_and_load().auxiliary;
                let account = slug_to_write(
                    ctx.state.llm_providers(),
                    FileChoice {
                        model: before.compaction.as_deref(),
                        account: before.compaction_account.as_deref(),
                    },
                    FileChoice {
                        model: model.as_ref().unwrap_or(&before.compaction).as_deref(),
                        account: account
                            .as_ref()
                            .unwrap_or(&before.compaction_account)
                            .as_deref(),
                    },
                )
                .await
                .map_err(|error| {
                    ErrorShape::new(error_codes::INVALID_REQUEST, error.to_string())
                })?;
                let instructions = optional_text(&ctx.params, "instructions");
                let max_context_tokens = match ctx.params.get("maxContextTokens") {
                    None => None,
                    Some(value) => Some(value.as_u64().ok_or_else(|| {
                        ErrorShape::new(
                            error_codes::INVALID_REQUEST,
                            "maxContextTokens must be a whole number (0 = no ceiling)",
                        )
                    })?),
                };
                antre_config::update_config(|cfg| {
                    if let Some(model) = model {
                        cfg.auxiliary.compaction = model;
                    }
                    cfg.auxiliary.compaction_account = account;
                    if let Some(instructions) = instructions {
                        cfg.chat.compaction.instructions = instructions;
                    }
                    if let Some(tokens) = max_context_tokens {
                        cfg.chat.compaction.max_context_tokens = tokens;
                    }
                })
                .map_err(|error| ErrorShape::new(error_codes::UNAVAILABLE, error.to_string()))?;
                Ok(settings(&antre_config::discover_and_load()))
            })
        }),
    );
}

#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    #[test]
    fn blank_text_clears_and_missing_text_keeps() {
        let params = json!({"model": "  ", "instructions": "Keep paths"});
        assert_eq!(optional_text(&params, "model"), Some(None));
        assert_eq!(
            optional_text(&params, "instructions"),
            Some(Some("Keep paths".to_string()))
        );
        assert_eq!(optional_text(&params, "other"), None);
        assert_eq!(optional_text(&json!({"model": null}), "model"), Some(None));
    }

    #[test]
    fn settings_report_the_compaction_fields() {
        let mut config = antre_config::AntreConfig::default();
        config.auxiliary.compaction = Some("anthropic::claude-haiku-5-5".into());
        config.auxiliary.compaction_account = Some("work".into());
        config.chat.compaction.instructions = Some("Keep paths".into());
        assert_eq!(
            settings(&config),
            json!({
                "model": "anthropic::claude-haiku-5-5",
                "account": "work",
                "effectiveModel": "anthropic::claude-haiku-5-5",
                "instructions": "Keep paths",
                "maxContextTokens": 400_000,
            })
        );
        config.auxiliary.compaction = None;
        config.chat.compaction.summary_model = Some("zai::glm-flash".into());
        assert_eq!(settings(&config)["effectiveModel"], "zai::glm-flash");
    }
}
