//! Accounts declared outside Antre: in `antre.toml`, in the environment and
//! in other tools' login files.

use std::collections::{HashMap, HashSet};

use {
    antre_config::{
        account_slug,
        schema::{ProviderAccount, ProviderEntry, ProvidersConfig},
    },
    antre_oauth::OAuthTokens,
    secrecy::{ExposeSecret, SecretString},
};

use crate::model::{Credential, Origin};

/// Shorter keys are not hinted at: four characters would be too much of them.
const MIN_HINTED_KEY: usize = 16;
const HINT_LEN: usize = 4;
const SUBSCRIPTION_TOKEN_MARKER: &str = "sk-ant-oat";

/// Whether a key is a Claude subscription token (`claude setup-token`),
/// whatever field or variable it was given in.
#[must_use]
pub fn is_subscription_token(key: &str) -> bool {
    key.contains(SUBSCRIPTION_TOKEN_MARKER)
}

/// A variable that holds a provider's key.
#[derive(Clone)]
pub struct EnvVariable {
    pub provider: String,
    pub name: String,
    pub value: SecretString,
    /// The variable only ever holds a Claude subscription token.
    pub setup_token: bool,
}

/// A login another tool made, read with the user's consent.
#[derive(Clone)]
pub struct ExternalLogin {
    pub provider: String,
    pub label: String,
    /// The file it is read from.
    pub path: String,
    pub tokens: OAuthTokens,
}

/// What accounts are matched with at startup and on a config reload.
pub struct SyncInput<'a> {
    /// The providers of `antre.toml`.
    pub providers: &'a ProvidersConfig,
    pub env: Vec<EnvVariable>,
    pub external: Vec<ExternalLogin>,
    /// `false` when the file could not be read: its accounts are then kept
    /// instead of being taken for deleted.
    pub complete: bool,
}

/// An account that must exist after the match.
pub(crate) struct Declared {
    pub provider: String,
    pub slug: String,
    pub label: Option<String>,
    pub credential: Credential,
    pub origin: Origin,
    pub reference: String,
    pub standby: bool,
    pub enabled: bool,
    pub endpoint: Option<String>,
    pub key: Option<SecretString>,
    pub tokens: Option<OAuthTokens>,
    pub replaces: Option<(String, HashMap<String, String>)>,
}

/// A `${VAR}` nothing replaced: the variable is not set.
fn is_unresolved(value: &str) -> bool {
    value.trim().starts_with("${") && value.trim().ends_with('}')
}

fn usable(secret: &Option<SecretString>) -> Option<SecretString> {
    secret
        .as_ref()
        .filter(|value| {
            let text = value.expose_secret().trim();
            !text.is_empty() && !is_unresolved(text)
        })
        .cloned()
}

fn is_written(secret: &Option<SecretString>) -> bool {
    secret
        .as_ref()
        .is_some_and(|value| !value.expose_secret().trim().is_empty())
}

/// The end of a key, for people to tell keys apart.
pub(crate) fn key_hint(key: &SecretString) -> Option<String> {
    let chars: Vec<char> = key.expose_secret().trim().chars().collect();
    (chars.len() >= MIN_HINTED_KEY).then(|| chars[chars.len() - HINT_LEN..].iter().collect())
}

pub(crate) fn key_credential(key: &SecretString) -> Credential {
    if is_subscription_token(key.expose_secret()) {
        Credential::SetupToken
    } else {
        Credential::ApiKey
    }
}

/// `base`, or `base-2`, `base-3`... when it is taken.
pub(crate) fn free_slug(base: &str, taken: &HashSet<String>) -> String {
    if !taken.contains(base) {
        return base.to_string();
    }
    let base: String = base.chars().take(58).collect();
    (2..)
        .map(|number| format!("{base}-{number}"))
        .find(|slug| !taken.contains(slug))
        .unwrap_or(base)
}

/// The provider's own `api_key` and `setup_token`, which still work: the
/// token is its default account, and a key next to it stands by as today.
fn provider_credentials(
    provider: &str,
    entry: &ProviderEntry,
    taken: &mut HashSet<String>,
) -> Vec<Declared> {
    let fields = [
        ("setup_token", &entry.setup_token, true),
        ("api_key", &entry.api_key, false),
    ];
    let mut declared: Vec<Declared> = Vec::new();
    for (field, secret, is_token) in fields {
        if !is_written(secret) {
            continue;
        }
        let key = usable(secret);
        let slug = if !taken.contains("default") {
            "default".to_string()
        } else {
            free_slug("primary", taken)
        };
        taken.insert(slug.clone());
        declared.push(Declared {
            provider: provider.to_string(),
            slug,
            label: None,
            credential: match &key {
                _ if is_token => Credential::SetupToken,
                Some(key) => key_credential(key),
                None => Credential::ApiKey,
            },
            origin: Origin::Config,
            reference: format!("providers.{provider}.{field}"),
            standby: !declared.is_empty(),
            enabled: true,
            endpoint: None,
            key,
            tokens: None,
            replaces: None,
        });
    }
    declared
}

fn listed_account(provider: &str, slug: String, account: &ProviderAccount) -> Option<Declared> {
    let (field, secret, credential) = if account.oauth {
        ("oauth", None, Credential::Oauth)
    } else if is_written(&account.setup_token) {
        (
            "setup_token",
            usable(&account.setup_token),
            Credential::SetupToken,
        )
    } else if is_written(&account.api_key) {
        let key = usable(&account.api_key);
        let credential = key.as_ref().map_or(Credential::ApiKey, key_credential);
        ("api_key", key, credential)
    } else if account.base_url.is_some() {
        ("base_url", None, Credential::None)
    } else {
        tracing::warn!(provider, account = %slug, "account has no credential, skipped");
        return None;
    };
    let filled = |value: &Option<String>| {
        value
            .as_deref()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    };
    Some(Declared {
        provider: provider.to_string(),
        reference: format!("providers.{provider}.accounts.{slug}.{field}"),
        slug,
        label: filled(&account.label),
        credential,
        origin: Origin::Config,
        standby: false,
        enabled: account.enabled,
        endpoint: filled(&account.base_url),
        key: secret,
        tokens: None,
        replaces: filled(&account.replaces).map(|old| (old, account.replaces_models.clone())),
    })
}

pub(crate) fn is_provider_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Every account the file, the environment and other tools declare.
pub(crate) fn declared(input: &SyncInput<'_>) -> Vec<Declared> {
    let mut out: Vec<Declared> = Vec::new();
    let mut names: Vec<&String> = input.providers.providers.keys().collect();
    names.sort();
    for provider in names {
        if !is_provider_id(provider) {
            tracing::warn!(
                provider,
                "provider name has unsupported characters, skipped"
            );
            continue;
        }
        let Some(entry) = input.providers.providers.get(provider) else {
            continue;
        };
        let mut taken: HashSet<String> = entry
            .accounts
            .iter()
            .filter(|account| !account.id.trim().is_empty())
            .map(|account| account_slug(&account.id))
            .collect();
        let listed = {
            let mut seen = HashSet::new();
            entry
                .accounts
                .iter()
                .filter(|account| !account.id.trim().is_empty())
                .filter_map(|account| {
                    let slug = account_slug(&account.id);
                    if !seen.insert(slug.clone()) {
                        tracing::warn!(provider, account = %slug, "duplicate account, skipped");
                        return None;
                    }
                    listed_account(provider, slug, account)
                })
                .collect::<Vec<_>>()
        };
        let own: Vec<Declared> = provider_credentials(provider, entry, &mut taken)
            .into_iter()
            .filter(|own| own.key.is_none() || !repeats(&listed, own.key.as_ref()))
            .collect();
        out.extend(own);
        out.extend(listed);
    }
    for variable in &input.env {
        if variable.value.expose_secret().trim().is_empty()
            || out
                .iter()
                .any(|known| known.provider == variable.provider && same_key(known, variable))
        {
            continue;
        }
        out.push(Declared {
            provider: variable.provider.clone(),
            slug: account_slug(&variable.name),
            label: Some(variable.name.clone()),
            credential: if variable.setup_token {
                Credential::SetupToken
            } else {
                key_credential(&variable.value)
            },
            origin: Origin::Env,
            reference: variable.name.clone(),
            standby: true,
            enabled: true,
            endpoint: None,
            key: Some(variable.value.clone()),
            tokens: None,
            replaces: None,
        });
    }
    out.extend(input.external.iter().map(|login| Declared {
        provider: login.provider.clone(),
        slug: account_slug(&login.label),
        label: Some(login.label.clone()),
        credential: Credential::Oauth,
        origin: Origin::External,
        reference: login.path.clone(),
        standby: true,
        enabled: true,
        endpoint: None,
        key: None,
        tokens: Some(login.tokens.clone()),
        replaces: None,
    }));
    out
}

fn same_key(known: &Declared, variable: &EnvVariable) -> bool {
    known
        .key
        .as_ref()
        .is_some_and(|key| key.expose_secret().trim() == variable.value.expose_secret().trim())
}

fn repeats(listed: &[Declared], key: Option<&SecretString>) -> bool {
    listed.iter().any(|account| {
        account.key.as_ref().zip(key).is_some_and(|(left, right)| {
            left.expose_secret().trim() == right.expose_secret().trim()
        })
    })
}
