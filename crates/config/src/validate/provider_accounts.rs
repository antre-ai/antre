//! Semantic checks for `[[providers.<name>.accounts]]`.

use {
    super::{Diagnostic, Severity},
    crate::schema::ProviderEntry,
    secrecy::{ExposeSecret, SecretString},
    std::collections::HashSet,
};

fn push(
    diagnostics: &mut Vec<Diagnostic>,
    severity: Severity,
    path: String,
    message: impl Into<String>,
) {
    diagnostics.push(Diagnostic {
        severity,
        category: "invalid-value",
        path,
        message: message.into(),
    });
}

/// `value` as it may be repeated in a message: a `${VAR}` reference, never
/// a key written in the file.
fn shown(value: &SecretString) -> &str {
    let text = value.expose_secret().trim();
    let is_reference = text
        .strip_prefix("${")
        .and_then(|rest| rest.strip_suffix('}'))
        .is_some_and(|name| {
            !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        });
    if is_reference {
        text
    } else {
        "..."
    }
}

/// A credential written on the provider itself still works, as its default
/// account; say what to write instead.
fn check_provider_credential(name: &str, entry: &ProviderEntry, diagnostics: &mut Vec<Diagnostic>) {
    for (field, secret) in [
        ("setup_token", &entry.setup_token),
        ("api_key", &entry.api_key),
    ] {
        let Some(secret) = secret
            .as_ref()
            .filter(|secret| !secret.expose_secret().trim().is_empty())
        else {
            continue;
        };
        diagnostics.push(Diagnostic {
            severity: Severity::Warning,
            category: "deprecated-field",
            path: format!("providers.{name}.{field}"),
            message: format!(
                "replaced by accounts; it is used as the provider's default account. Write:\n  [[providers.{name}.accounts]]\n  id = \"default\"\n  {field} = \"{}\"",
                shown(secret)
            ),
        });
    }
}

pub(super) fn check_provider_accounts(
    providers: &crate::schema::ProvidersConfig,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let mut replaced: HashSet<&str> = HashSet::new();
    for (name, entry) in &providers.providers {
        check_provider_credential(name, entry, diagnostics);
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
            } else if !seen.insert(crate::account_slug(id)) {
                push(
                    diagnostics,
                    Severity::Error,
                    format!("{path}.id"),
                    "account ids must be unique within a provider",
                );
            } else if !crate::is_account_slug(id) {
                push(
                    diagnostics,
                    Severity::Warning,
                    format!("{path}.id"),
                    format!(
                        "an account id holds lower-case letters, digits, '-' and '_'; this one is read as \"{}\"",
                        crate::account_slug(id)
                    ),
                );
            }
            if let Some(old) = account.replaces.as_deref().map(str::trim) {
                let problem = if old == name {
                    Some("an account cannot replace its own provider".to_string())
                } else if !old.starts_with("custom-") {
                    Some("only a custom provider (custom-...) can be replaced".to_string())
                } else if providers.providers.contains_key(old) {
                    Some(format!(
                        "[providers.{old}] is still declared and wins; remove it"
                    ))
                } else if !replaced.insert(old) {
                    Some(format!("{old} is already replaced by another account"))
                } else {
                    None
                };
                if let Some(problem) = problem {
                    push(
                        diagnostics,
                        Severity::Warning,
                        format!("{path}.replaces"),
                        problem,
                    );
                }
            } else if !account.replaces_models.is_empty() {
                push(
                    diagnostics,
                    Severity::Warning,
                    format!("{path}.replaces_models"),
                    "only read together with replaces",
                );
            }
            let has_secret = |secret: &Option<SecretString>| {
                secret
                    .as_ref()
                    .is_some_and(|value| !value.expose_secret().trim().is_empty())
            };
            if has_secret(&account.api_key) && has_secret(&account.setup_token) {
                push(
                    diagnostics,
                    Severity::Error,
                    path.clone(),
                    "an account has one credential: keep api_key or setup_token",
                );
            }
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
