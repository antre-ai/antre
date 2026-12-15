//! Semantic checks for `[[providers.<name>.accounts]]`.

use {
    super::{Diagnostic, Severity},
    secrecy::ExposeSecret,
    std::collections::HashSet,
};

fn push(diagnostics: &mut Vec<Diagnostic>, severity: Severity, path: String, message: &str) {
    diagnostics.push(Diagnostic {
        severity,
        category: "invalid-value",
        path,
        message: message.into(),
    });
}

pub(super) fn check_provider_accounts(
    providers: &crate::schema::ProvidersConfig,
    diagnostics: &mut Vec<Diagnostic>,
) {
    for (name, entry) in &providers.providers {
        let mut seen = HashSet::new();
        for (index, account) in entry.accounts.iter().enumerate() {
            let path = format!("providers.{name}.accounts[{index}]");
            let id = account.id.trim();
            if id.is_empty() {
                push(
                    diagnostics,
                    Severity::Error,
                    format!("{path}.id"),
                    "every account needs a non-empty id",
                );
            } else if !seen.insert(id.to_string()) {
                push(
                    diagnostics,
                    Severity::Error,
                    format!("{path}.id"),
                    "account ids must be unique within a provider",
                );
            }
            let has_secret = |secret: &Option<secrecy::SecretString>| {
                secret
                    .as_ref()
                    .is_some_and(|value| !value.expose_secret().trim().is_empty())
            };
            let has_key = has_secret(&account.api_key) || has_secret(&account.setup_token);
            if account.oauth && has_key {
                push(
                    diagnostics,
                    Severity::Warning,
                    path,
                    "an OAuth account uses its stored login; its api_key/setup_token is ignored",
                );
            } else if !account.oauth && !has_key {
                push(
                    diagnostics,
                    Severity::Warning,
                    path,
                    "account has neither api_key nor setup_token and will be skipped",
                );
            }
        }
    }
}
