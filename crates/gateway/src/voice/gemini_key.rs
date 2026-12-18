use secrecy::SecretString;

const ENV_VARS: [&str; 2] = ["GEMINI_API_KEY", "GOOGLE_API_KEY"];

/// Resolve the Gemini STT key: voice-specific config (or credential store) ->
/// `GEMINI_API_KEY` / `GOOGLE_API_KEY` -> the Automatic account of the Gemini
/// LLM provider.
pub(crate) fn resolve_gemini_key(cfg: &antre_config::AntreConfig) -> Option<SecretString> {
    resolve_with(
        cfg,
        |name| std::env::var(name).ok(),
        || super::llm_key("gemini"),
    )
}

fn resolve_with(
    cfg: &antre_config::AntreConfig,
    env: impl Fn(&str) -> Option<String>,
    llm_key: impl FnOnce() -> Option<SecretString>,
) -> Option<SecretString> {
    cfg.voice
        .stt
        .gemini
        .api_key
        .clone()
        .or_else(|| {
            ENV_VARS
                .into_iter()
                .filter_map(&env)
                .find(|value| !value.trim().is_empty())
                .map(SecretString::from)
        })
        .or_else(llm_key)
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, secrecy::ExposeSecret};

    fn no_env(_: &str) -> Option<String> {
        None
    }

    fn llm_key() -> Option<SecretString> {
        Some(SecretString::from("llm-key".to_string()))
    }

    fn resolved(
        cfg: &antre_config::AntreConfig,
        env: impl Fn(&str) -> Option<String>,
        llm_key: impl FnOnce() -> Option<SecretString>,
    ) -> Option<String> {
        resolve_with(cfg, env, llm_key).map(|key| key.expose_secret().to_owned())
    }

    #[test]
    fn no_key_anywhere_resolves_to_none() {
        let cfg = antre_config::AntreConfig::default();
        assert!(resolved(&cfg, no_env, || None).is_none());
    }

    #[test]
    fn the_llm_account_is_the_last_fallback() {
        let cfg = antre_config::AntreConfig::default();
        assert_eq!(resolved(&cfg, no_env, llm_key).as_deref(), Some("llm-key"));
    }

    #[test]
    fn env_vars_win_over_llm_keys_and_skip_blank_values() {
        let cfg = antre_config::AntreConfig::default();

        let google_env = |name: &str| (name == "GOOGLE_API_KEY").then(|| "google-env".to_string());
        assert_eq!(
            resolved(&cfg, google_env, llm_key).as_deref(),
            Some("google-env")
        );

        let blank_gemini_env = |name: &str| match name {
            "GEMINI_API_KEY" => Some(" ".to_string()),
            "GOOGLE_API_KEY" => Some("google-env".to_string()),
            _ => None,
        };
        assert_eq!(
            resolved(&cfg, blank_gemini_env, llm_key).as_deref(),
            Some("google-env")
        );

        let both_env = |name: &str| match name {
            "GEMINI_API_KEY" => Some("gemini-env".to_string()),
            "GOOGLE_API_KEY" => Some("google-env".to_string()),
            _ => None,
        };
        assert_eq!(
            resolved(&cfg, both_env, llm_key).as_deref(),
            Some("gemini-env")
        );
    }

    #[test]
    fn voice_key_wins_over_everything() {
        let mut cfg = antre_config::AntreConfig::default();
        cfg.voice.stt.gemini.api_key = Some(SecretString::from("voice-key".to_string()));
        let env = |_: &str| Some("env-key".to_string());
        assert_eq!(resolved(&cfg, env, llm_key).as_deref(), Some("voice-key"));
    }
}
