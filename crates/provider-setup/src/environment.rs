//! Provider credentials found outside Antre: environment variables, and the
//! logins of other tools when the user allows reading them.

use std::collections::HashMap;

use {
    antre_accounts::{EnvVariable, ExternalLogin},
    antre_config::schema::{ExternalCredentialSource, ProvidersConfig},
    secrecy::SecretString,
};

use crate::{
    known_providers::{AuthType, known_providers},
    oauth::{codex_cli_auth_path, read_codex_cli_tokens},
};

pub(crate) const CODEX_PROVIDER: &str = "openai-codex";
pub(crate) const CODEX_CLI_LABEL: &str = "Codex CLI";

/// Variables besides each provider's own: provider, name, and whether it
/// only ever holds a Claude subscription token.
const OTHER_VARIABLES: &[(&str, &str, bool)] = &[
    ("gemini", "GOOGLE_API_KEY", false),
    ("anthropic", "ANTHROPIC_OAUTH_TOKEN", true),
];

/// A key whose provider is named by another variable; the bare names are the
/// older form.
const GENERIC_KEYS: [&str; 2] = ["ANTRE_API_KEY", "API_KEY"];
const GENERIC_PROVIDERS: [&str; 2] = ["ANTRE_PROVIDER", "PROVIDER"];

/// The variables that belong to one provider, as in [`OTHER_VARIABLES`].
fn named_variables() -> impl Iterator<Item = (&'static str, &'static str, bool)> {
    known_providers()
        .into_iter()
        .filter_map(|provider| Some((provider.name, provider.env_key?, false)))
        .chain(OTHER_VARIABLES.iter().copied())
}

/// Every variable [`provider_variables`] can read a key from, set or not.
#[must_use]
pub fn provider_variable_names() -> Vec<&'static str> {
    named_variables()
        .map(|(_, name, _)| name)
        .chain(GENERIC_KEYS)
        .collect()
}

/// Every provider key in the environment. The process wins over `overrides`
/// (`[env]`, then the variables saved in the UI).
#[must_use]
pub fn provider_variables(overrides: &HashMap<String, String>) -> Vec<EnvVariable> {
    variables_from(|name| {
        std::env::var(name)
            .ok()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| overrides.get(name).cloned())
    })
}

fn variables_from(lookup: impl Fn(&str) -> Option<String>) -> Vec<EnvVariable> {
    let filled = |name: &str| lookup(name).filter(|value| !value.trim().is_empty());
    let mut variables: Vec<EnvVariable> = named_variables()
        .filter_map(|(provider, name, setup_token)| {
            Some(EnvVariable {
                provider: provider.to_string(),
                name: name.to_string(),
                value: SecretString::from(filled(name)?),
                setup_token,
            })
        })
        .collect();

    let named = GENERIC_PROVIDERS
        .into_iter()
        .find_map(filled)
        .and_then(|name| antre_config::normalize_provider_name(&name));
    let key = GENERIC_KEYS
        .into_iter()
        .find_map(|name| filled(name).map(|value| (name, value)));
    if let Some((provider, (name, value))) = named.zip(key)
        && known_providers()
            .iter()
            .any(|known| known.name == provider && known.auth_type == AuthType::ApiKey)
    {
        variables.push(EnvVariable {
            provider,
            name: name.to_string(),
            value: SecretString::from(value),
            setup_token: false,
        });
    }
    variables
}

/// Logins of other tools the user allowed in
/// `[providers] external_credentials`.
pub(crate) fn external_logins(config: &ProvidersConfig) -> Vec<ExternalLogin> {
    let allowed = config
        .external_credentials
        .contains(&ExternalCredentialSource::CodexCli);
    if !allowed {
        return Vec::new();
    }
    let Some(path) = codex_cli_auth_path() else {
        return Vec::new();
    };
    match read_codex_cli_tokens(&path) {
        Ok(tokens) => vec![ExternalLogin {
            provider: CODEX_PROVIDER.to_string(),
            label: CODEX_CLI_LABEL.to_string(),
            path: path.display().to_string(),
            tokens,
        }],
        Err(error) => {
            tracing::debug!(%error, "no Codex CLI login to use");
            Vec::new()
        },
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, secrecy::ExposeSecret};

    fn found(values: &[(&str, &str)]) -> Vec<(String, String, String, bool)> {
        let values: HashMap<String, String> = values
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect();
        variables_from(|name| values.get(name).cloned())
            .into_iter()
            .map(|variable| {
                (
                    variable.provider,
                    variable.name,
                    variable.value.expose_secret().to_string(),
                    variable.setup_token,
                )
            })
            .collect()
    }

    fn row(provider: &str, name: &str, value: &str, token: bool) -> (String, String, String, bool) {
        (provider.into(), name.into(), value.into(), token)
    }

    #[test]
    fn each_provider_variable_is_found_and_blank_ones_are_not() {
        assert_eq!(
            found(&[
                ("OPENAI_API_KEY", "sk-openai"),
                ("GROQ_API_KEY", "  "),
                ("GOOGLE_API_KEY", "google"),
                ("UNRELATED", "x"),
            ]),
            vec![
                row("openai", "OPENAI_API_KEY", "sk-openai", false),
                row("gemini", "GOOGLE_API_KEY", "google", false),
            ]
        );
    }

    #[test]
    fn the_claude_token_variable_is_marked_as_a_subscription_token() {
        assert_eq!(found(&[("ANTHROPIC_OAUTH_TOKEN", "token")]), vec![row(
            "anthropic",
            "ANTHROPIC_OAUTH_TOKEN",
            "token",
            true
        )]);
    }

    #[test]
    fn every_variable_that_can_be_returned_is_named() {
        let names = provider_variable_names();
        for skipped in [None, Some("ANTRE_API_KEY")] {
            let returned = variables_from(|name| match name {
                "ANTRE_PROVIDER" => Some("openai".into()),
                _ if Some(name) == skipped => None,
                _ => Some("key".into()),
            });
            assert_eq!(returned.len(), names.len() - 1, "one generic key is used");
            for variable in returned {
                assert!(names.contains(&variable.name.as_str()), "{}", variable.name);
            }
        }
        for expected in [
            "OPENAI_API_KEY",
            "GOOGLE_API_KEY",
            "ANTHROPIC_OAUTH_TOKEN",
            "ANTRE_API_KEY",
            "API_KEY",
        ] {
            assert!(names.contains(&expected), "{expected}");
        }
    }

    #[test]
    fn the_generic_pair_names_its_provider() {
        assert_eq!(
            found(&[("ANTRE_PROVIDER", "google"), ("ANTRE_API_KEY", "key")]),
            vec![row("gemini", "ANTRE_API_KEY", "key", false)]
        );
        assert_eq!(found(&[("PROVIDER", "openai"), ("API_KEY", "key")]), vec![
            row("openai", "API_KEY", "key", false)
        ]);
        assert!(found(&[("ANTRE_API_KEY", "key")]).is_empty());
        // A login provider takes no key.
        assert!(found(&[("PROVIDER", "github-copilot"), ("API_KEY", "key")]).is_empty());
    }

    #[test]
    fn saved_variables_are_used_when_the_process_has_none() {
        let overrides = HashMap::from([("NOVITA_API_KEY".to_string(), "saved".to_string())]);
        if std::env::var("NOVITA_API_KEY").is_err() {
            assert!(
                provider_variables(&overrides)
                    .iter()
                    .any(|v| v.name == "NOVITA_API_KEY" && v.value.expose_secret() == "saved")
            );
        }
    }

    #[test]
    fn other_tools_are_not_read_without_consent() {
        assert!(external_logins(&ProvidersConfig::default()).is_empty());
    }
}
