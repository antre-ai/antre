//! Semantic checks for `[openai_api]`.

use super::{Diagnostic, Severity};

pub(super) fn check_openai_api(
    config: &crate::schema::OpenAiApiConfig,
    diagnostics: &mut Vec<Diagnostic>,
) {
    diagnostics.extend(
        config
            .problems()
            .into_iter()
            .map(|(field, message)| Diagnostic {
                severity: Severity::Error,
                category: "invalid-value",
                path: format!("openai_api.{field}"),
                message,
            }),
    );
    if config.enabled && config.requests_per_minute == 0 {
        diagnostics.push(Diagnostic {
            severity: Severity::Warning,
            category: "security",
            path: "openai_api.requests_per_minute".into(),
            message: "0 turns off the per-key rate limit of the OpenAI-compatible API".into(),
        });
    }
}

#[cfg(test)]
mod tests {
    use {super::*, crate::schema::OpenAiApiConfig};

    fn check(config: &OpenAiApiConfig) -> Vec<Diagnostic> {
        let mut diagnostics = Vec::new();
        check_openai_api(config, &mut diagnostics);
        diagnostics
    }

    #[test]
    fn default_config_is_clean() {
        assert!(check(&OpenAiApiConfig::default()).is_empty());
    }

    #[test]
    fn rejects_bad_origins_and_zero_timeout() {
        let config = OpenAiApiConfig {
            enabled: true,
            requests_per_minute: 0,
            agent_timeout_secs: 0,
            allowed_origins: vec![
                "*".into(),
                "https://app.example.com".into(),
                "http://localhost:5173".into(),
                "https://example.com/path".into(),
                "ftp://example.com".into(),
            ],
            ..Default::default()
        };
        let paths: Vec<_> = check(&config).into_iter().map(|d| d.path).collect();
        assert_eq!(paths, vec![
            "openai_api.agent_timeout_secs",
            "openai_api.allowed_origins[0]",
            "openai_api.allowed_origins[3]",
            "openai_api.allowed_origins[4]",
            "openai_api.requests_per_minute",
        ]);
    }

    #[test]
    fn origin_matching_is_exact() {
        let config = OpenAiApiConfig {
            allowed_origins: vec!["https://app.example.com/".into()],
            ..Default::default()
        };
        assert!(config.allows_origin("https://app.example.com"));
        assert!(config.allows_origin("HTTPS://APP.EXAMPLE.COM"));
        assert!(!config.allows_origin("https://app.example.com.evil.test"));
        assert!(!config.allows_origin("http://app.example.com"));
    }
}
