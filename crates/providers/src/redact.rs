//! Keeps credentials out of what a provider says. An API can repeat the key
//! it was sent in an error, and that text reaches the error card, the
//! database and the logs.

use std::{
    collections::{HashMap, VecDeque},
    sync::{LazyLock, RwLock},
};

use {
    antre_agents::{
        model::{ProviderAttemptEvent, StreamEvent},
        provider_error::ProviderFailure,
    },
    regex::{Captures, Regex},
    secrecy::{ExposeSecret, SecretString},
};

const REDACTED: &str = "[REDACTED]";

/// A shorter one ("none", "ollama") is a placeholder, and would blank out
/// ordinary words.
const MIN_CREDENTIAL_LEN: usize = 8;

/// Tokens kept per login: those of a call in flight during a renewal may
/// still come back.
const TOKENS_PER_LOGIN: usize = 8;

/// Credentials the providers send, which may have no recognizable shape.
#[derive(Default)]
struct Sent {
    keys: Vec<SecretString>,
    /// By login id, oldest first.
    logins: HashMap<String, VecDeque<SecretString>>,
}

static SENT: LazyLock<RwLock<Sent>> = LazyLock::new(RwLock::default);

fn same(left: &SecretString, right: &str) -> bool {
    left.expose_secret() == right
}

/// Hide `key` from now on, wherever a provider repeats it.
pub(crate) fn remember_key(key: &str) {
    let key = key.trim();
    let known = |sent: &Sent| sent.keys.iter().any(|known| same(known, key));
    if key.len() < MIN_CREDENTIAL_LEN || known(&SENT.read().unwrap_or_else(|e| e.into_inner())) {
        return;
    }
    let mut sent = SENT.write().unwrap_or_else(|e| e.into_inner());
    if !known(&sent) {
        sent.keys.push(SecretString::from(key.to_string()));
    }
}

/// Like [`remember_key`], for a token of `login` that will be renewed.
pub(crate) fn remember_token(login: &str, token: &str) {
    let token = token.trim();
    let known = |sent: &Sent| {
        sent.logins
            .get(login)
            .is_some_and(|tokens| tokens.iter().any(|known| same(known, token)))
    };
    if token.len() < MIN_CREDENTIAL_LEN || known(&SENT.read().unwrap_or_else(|e| e.into_inner())) {
        return;
    }
    let mut sent = SENT.write().unwrap_or_else(|e| e.into_inner());
    if known(&sent) {
        return;
    }
    let tokens = sent.logins.entry(login.to_string()).or_default();
    tokens.push_back(SecretString::from(token.to_string()));
    if tokens.len() > TOKENS_PER_LOGIN {
        tokens.pop_front();
    }
}

/// `key=value` and `"key": "value"`, in a URL, a header or JSON.
static NAMED: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
        r#"(?i)([?&](?:key|token|sig|signature)=|\b(?:x-(?:goog-)?api-key|api[_-]?key|(?:access|refresh|id|auth)[_-]?token|client[_-]secret|authorization)\\?["']?\s*[:=]\s*(?:\\?["'])?(?:(?:bearer|basic|token)\s+)?)([^\s"'\\,;&<>(){}\[\]]+)"#,
    )
    .ok()
});

static SCHEME: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r"(?i)\b((?:bearer|basic)\s+)([A-Za-z0-9._~+/=*-]+)").ok());

/// The prefixes providers give their keys; `*` and `…` because some print
/// a key with its middle hidden. `tid=` starts a Copilot token.
static SHAPED: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
        r"\b()((?:sk|pk|rk|xai|pplx|nvapi|csk|gsk|hf|r8|fw)[-_][A-Za-z0-9._*…-]{6,}|(?:gh[pousr]_|github_pat_|glpat-|AIza|AKIA|ASIA|ya29\.|eyJ)[A-Za-z0-9._*…/+-]{8,}|tid=[^\s\x22']+)",
    )
    .ok()
});

static USER_INFO: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"(://)([^/\s@]+)@").ok());

/// Words also follow "bearer" or "api key:"; keys have digits or are long.
fn looks_secret(value: &str) -> bool {
    value.len() >= 32
        || value
            .chars()
            .any(|letter| letter.is_ascii_digit() || matches!(letter, '*' | '…'))
}

/// `text` without the credentials the providers were given, nor anything
/// shaped like one.
pub(crate) fn redact(text: &str) -> String {
    let mut clean = text.to_string();
    {
        let sent = SENT.read().unwrap_or_else(|e| e.into_inner());
        let mut found: Vec<&str> = sent
            .keys
            .iter()
            .chain(sent.logins.values().flatten())
            .map(|known| known.expose_secret())
            .filter(|known| text.contains(known))
            .collect();
        // A key can be the start of another one.
        found.sort_unstable_by_key(|known| std::cmp::Reverse(known.len()));
        for known in found {
            clean = clean.replace(known, REDACTED);
        }
    }
    let (Some(user_info), Some(named), Some(scheme), Some(shaped)) =
        (&*USER_INFO, &*NAMED, &*SCHEME, &*SHAPED)
    else {
        return REDACTED.to_string();
    };
    clean = user_info
        .replace_all(&clean, |found: &Captures<'_>| {
            format!("{}{REDACTED}@", &found[1])
        })
        .into_owned();
    for pattern in [named, scheme, shaped] {
        clean = pattern
            .replace_all(&clean, |found: &Captures<'_>| {
                let in_query = found[1].starts_with(['?', '&']);
                if in_query || looks_secret(&found[2]) {
                    format!("{}{REDACTED}", &found[1])
                } else {
                    found[0].to_string()
                }
            })
            .into_owned();
    }
    clean
}

fn redact_failure(mut failure: ProviderFailure) -> ProviderFailure {
    failure.message = redact(&failure.message);
    failure
}

/// `error` without credentials. It keeps its type when it has nothing to
/// hide, and when it is a typed failure or an HTTP client error.
pub(crate) fn redact_error(error: anyhow::Error) -> anyhow::Error {
    if let Some(failure) = ProviderFailure::find(&error) {
        let clean = redact_failure(failure.clone());
        return if clean == *failure && is_clean(&error) {
            error
        } else {
            clean.into()
        };
    }
    if is_clean(&error) {
        return error;
    }
    match error.downcast::<reqwest::Error>() {
        Ok(http) => http.without_url().into(),
        Err(error) => anyhow::anyhow!(redact(&format!("{error:#}"))),
    }
}

fn is_clean(error: &anyhow::Error) -> bool {
    let text = format!("{error:#}");
    redact(&text) == text
}

pub(crate) fn redact_event(event: StreamEvent) -> StreamEvent {
    match event {
        StreamEvent::Error(message) => StreamEvent::Error(redact(&message)),
        StreamEvent::Failure(failure) => StreamEvent::Failure(redact_failure(failure)),
        StreamEvent::ProviderRaw(raw) if is_error_payload(&raw) => {
            StreamEvent::ProviderRaw(redact_json(raw))
        },
        event => event,
    }
}

/// Answers are left alone: only what an API says of a failure is cleaned.
fn is_error_payload(raw: &serde_json::Value) -> bool {
    let failed = |value: &serde_json::Value| {
        value.get("error").is_some_and(|error| !error.is_null())
            || value
                .get("type")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|kind| kind == "error" || kind.ends_with(".failed"))
    };
    failed(raw) || raw.get("response").is_some_and(failed)
}

fn redact_json(value: serde_json::Value) -> serde_json::Value {
    use serde_json::Value;
    match value {
        Value::String(text) => Value::String(redact(&text)),
        Value::Array(items) => Value::Array(items.into_iter().map(redact_json).collect()),
        Value::Object(fields) => Value::Object(
            fields
                .into_iter()
                .map(|(name, value)| (name, redact_json(value)))
                .collect(),
        ),
        value => value,
    }
}

pub(crate) fn redact_attempt(attempt: ProviderAttemptEvent) -> ProviderAttemptEvent {
    match attempt {
        ProviderAttemptEvent::Failed { identity, error } => ProviderAttemptEvent::Failed {
            identity,
            error: redact(&error),
        },
        attempt => attempt,
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
