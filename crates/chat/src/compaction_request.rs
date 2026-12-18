//! Which model summarizes a compaction run and what it must keep.

use {
    antre_config::{AntreConfig, CompactionConfig, CompactionMode},
    serde_json::Value,
};

/// The model and instructions for one compaction run.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct CompactionRequest {
    pub model: Option<String>,
    /// Account (id or slug) of that model's provider.
    pub account: Option<String>,
    pub instructions: Option<String>,
}

fn param(params: &Value, key: &str) -> Option<String> {
    params
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn non_empty(value: Option<&String>) -> Option<String> {
    value
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

impl CompactionRequest {
    /// First set wins: this run's `model` / `instructions` params, the
    /// agent's `compaction_model` / `compaction_instructions`, then
    /// `[auxiliary] compaction` (or `chat.compaction.summary_model`) and
    /// `chat.compaction.instructions`. No model means the session's. The
    /// account comes from where the model does.
    #[must_use]
    pub(crate) fn resolve(params: &Value, config: &AntreConfig, agent_id: &str) -> Self {
        let preset = config.agents.get_preset(agent_id);
        let with_account =
            |model: Option<String>, account: Option<String>| model.map(|model| (model, account));
        let (model, account) = with_account(
            param(params, "model"),
            param(params, "accountId").or_else(|| param(params, "account")),
        )
        .or_else(|| {
            let preset = preset?;
            with_account(
                non_empty(preset.compaction_model.as_ref()),
                non_empty(preset.compaction_account.as_ref()),
            )
        })
        .or_else(|| {
            with_account(
                non_empty(config.auxiliary.compaction.as_ref())
                    .or_else(|| non_empty(config.chat.compaction.summary_model.as_ref())),
                non_empty(config.auxiliary.compaction_account.as_ref()),
            )
        })
        .unzip();
        let account = account.flatten();
        let instructions = param(params, "instructions")
            .or_else(|| {
                non_empty(preset.and_then(|preset| preset.compaction_instructions.as_ref()))
            })
            .or_else(|| non_empty(config.chat.compaction.instructions.as_ref()));
        Self {
            model,
            account,
            instructions,
        }
    }

    /// The compaction config for this run: the instructions set, and the
    /// local strategies upgraded to `structured` when there are
    /// instructions, since only a model can follow them.
    #[must_use]
    pub(crate) fn apply(&self, config: &CompactionConfig) -> CompactionConfig {
        let mut config = config.clone();
        config.instructions.clone_from(&self.instructions);
        if cfg!(feature = "llm-compaction")
            && self.instructions.is_some()
            && matches!(
                config.mode,
                CompactionMode::Deterministic | CompactionMode::RecencyPreserving
            )
        {
            config.mode = CompactionMode::Structured;
        }
        config
    }
}

/// The sentence appended to a summary prompt for `instructions`.
#[must_use]
pub(crate) fn instructions_directive(instructions: Option<&str>) -> String {
    instructions.map_or_else(String::new, |text| {
        format!("\n\nThe user asked this summary to follow these instructions: {text}")
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    fn config() -> AntreConfig {
        let mut config = AntreConfig::default();
        config.auxiliary.compaction = Some("zai::glm-flash".into());
        config.auxiliary.compaction_account = Some("perso".into());
        config.chat.compaction.instructions = Some("Keep decisions".into());
        let preset = config.agents.presets.entry("coder".into()).or_default();
        preset.compaction_model = Some("anthropic::claude-haiku-5-5".into());
        preset.compaction_account = Some("work".into());
        preset.compaction_instructions = Some("Keep file paths".into());
        config
    }

    #[test]
    fn run_params_win_over_agent_and_config() {
        let request = CompactionRequest::resolve(
            &json!({"model": "openai::gpt-5-mini", "instructions": "Keep test names"}),
            &config(),
            "coder",
        );
        assert_eq!(request.model.as_deref(), Some("openai::gpt-5-mini"));
        assert_eq!(request.account, None, "an account goes with its own model");
        assert_eq!(request.instructions.as_deref(), Some("Keep test names"));
    }

    #[test]
    fn agent_settings_win_over_global_ones() {
        let request = CompactionRequest::resolve(&json!({}), &config(), "coder");
        assert_eq!(
            request.model.as_deref(),
            Some("anthropic::claude-haiku-5-5")
        );
        assert_eq!(request.account.as_deref(), Some("work"));
        assert_eq!(request.instructions.as_deref(), Some("Keep file paths"));
    }

    #[test]
    fn global_settings_apply_to_other_agents() {
        let request = CompactionRequest::resolve(&json!({"model": "  "}), &config(), "main");
        assert_eq!(request.model.as_deref(), Some("zai::glm-flash"));
        assert_eq!(request.account.as_deref(), Some("perso"));
        assert_eq!(request.instructions.as_deref(), Some("Keep decisions"));
        let none = CompactionRequest::resolve(&json!({}), &AntreConfig::default(), "main");
        assert_eq!(none, CompactionRequest::default());
    }

    #[cfg(feature = "llm-compaction")]
    #[test]
    fn instructions_need_a_model_strategy() {
        let request = CompactionRequest {
            model: None,
            account: None,
            instructions: Some("Keep test names".into()),
        };
        let config = request.apply(&CompactionConfig::default());
        assert_eq!(config.mode, CompactionMode::Structured);
        assert_eq!(config.instructions.as_deref(), Some("Keep test names"));

        let local = CompactionConfig {
            mode: CompactionMode::Deterministic,
            ..CompactionConfig::default()
        };
        assert_eq!(request.apply(&local).mode, CompactionMode::Structured);
        let plain = CompactionRequest::default().apply(&local);
        assert_eq!(plain.mode, CompactionMode::Deterministic);
    }
}
