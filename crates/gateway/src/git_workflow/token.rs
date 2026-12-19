//! The user's forge token, found where `gh` looks for it: `GH_TOKEN` and
//! `GITHUB_TOKEN` for github.com, `GH_ENTERPRISE_TOKEN` and
//! `GITHUB_ENTERPRISE_TOKEN` for other hosts, then `gh auth token`.

use std::time::Duration;

use {
    antre_projects::git::RemoteRepo,
    base64::Engine,
    secrecy::{ExposeSecret, SecretString},
    tokio::process::Command,
};

use crate::state::GatewayState;

const GH_TIMEOUT: Duration = Duration::from_secs(10);
pub const GITHUB_HOST: &str = "github.com";

fn keys_for(host: &str) -> &'static [&'static str] {
    if host == GITHUB_HOST {
        &["GH_TOKEN", "GITHUB_TOKEN"]
    } else {
        &["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]
    }
}

/// The first non-empty value among `sources`, in the order of `keys_for`.
#[must_use]
pub fn pick(host: &str, sources: &[(String, String)]) -> Option<SecretString> {
    keys_for(host).iter().find_map(|key| {
        sources
            .iter()
            .find(|(name, value)| name == key && !value.trim().is_empty())
            .map(|(_, value)| SecretString::from(value.trim().to_string()))
    })
}

/// Settings › Environment variables first, then the gateway's own environment, then
/// the `gh` CLI's login for this host.
pub async fn resolve(state: &GatewayState, host: &str) -> Option<SecretString> {
    if let Some(store) = state.credential_store.as_ref()
        && let Ok(values) = store.get_all_env_values().await
        && let Some(token) = pick(host, &values)
    {
        return Some(token);
    }
    let process: Vec<(String, String)> = keys_for(host)
        .iter()
        .filter_map(|key| {
            std::env::var(key)
                .ok()
                .map(|value| (key.to_string(), value))
        })
        .collect();
    if let Some(token) = pick(host, &process) {
        return Some(token);
    }
    gh_auth_token(host).await
}

async fn gh_auth_token(host: &str) -> Option<SecretString> {
    let mut command = Command::new("gh");
    command
        .args(["auth", "token", "--hostname", host])
        .env("GH_PROMPT_DISABLED", "1")
        .kill_on_drop(true);
    let output = tokio::time::timeout(GH_TIMEOUT, command.output())
        .await
        .ok()?
        .ok()?;
    let token = String::from_utf8(output.stdout).ok()?;
    (output.status.success() && !token.trim().is_empty())
        .then(|| SecretString::from(token.trim().to_string()))
}

/// Git config entries, passed through the environment so the token never
/// shows on a command line, that authenticate HTTPS requests to the remote.
#[must_use]
pub fn git_auth_env(remote: &RemoteRepo, token: Option<&SecretString>) -> Vec<(String, String)> {
    let Some(token) = token.filter(|_| remote.https) else {
        return Vec::new();
    };
    let basic = base64::engine::general_purpose::STANDARD
        .encode(format!("x-access-token:{}", token.expose_secret()));
    vec![
        ("GIT_CONFIG_COUNT".into(), "1".into()),
        (
            "GIT_CONFIG_KEY_0".into(),
            format!("http.https://{}/.extraheader", remote.host),
        ),
        (
            "GIT_CONFIG_VALUE_0".into(),
            format!("AUTHORIZATION: basic {basic}"),
        ),
    ]
}

/// Remove the token from text shown to the user.
#[must_use]
pub fn redact(text: &str, token: Option<&SecretString>) -> String {
    match token.map(ExposeSecret::expose_secret) {
        Some(secret) if !secret.is_empty() => text.replace(secret, "[REDACTED]"),
        _ => text.to_string(),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn pairs(raw: &[(&str, &str)]) -> Vec<(String, String)> {
        raw.iter()
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect()
    }

    #[test]
    fn tokens_follow_gh_precedence_per_host() {
        let sources = pairs(&[
            ("GITHUB_TOKEN", "second"),
            ("GH_TOKEN", " first "),
            ("GH_ENTERPRISE_TOKEN", "ghe"),
        ]);
        assert_eq!(
            pick("github.com", &sources).unwrap().expose_secret(),
            "first"
        );
        assert_eq!(
            pick("ghe.example.com", &sources).unwrap().expose_secret(),
            "ghe"
        );
        assert!(pick("github.com", &pairs(&[("GH_TOKEN", "  ")])).is_none());
        assert!(pick("ghe.example.com", &pairs(&[("GH_TOKEN", "x")])).is_none());
    }

    #[test]
    fn auth_env_is_only_for_https_remotes() {
        let token = SecretString::from("tok".to_string());
        let mut remote = antre_projects::git::parse_remote("https://github.com/o/r").unwrap();
        let env = git_auth_env(&remote, Some(&token));
        assert_eq!(env[1].1, "http.https://github.com/.extraheader");
        assert_eq!(env[2].1, "AUTHORIZATION: basic eC1hY2Nlc3MtdG9rZW46dG9r");
        assert!(git_auth_env(&remote, None).is_empty());
        remote.https = false;
        assert!(git_auth_env(&remote, Some(&token)).is_empty());
    }

    #[test]
    fn tokens_are_redacted() {
        let token = SecretString::from("s3cr3t".to_string());
        assert_eq!(
            redact("fatal: s3cr3t rejected", Some(&token)),
            "fatal: [REDACTED] rejected"
        );
        assert_eq!(redact("plain", None), "plain");
    }
}
