//! Why a server did not start, as text that can be shown and sent to clients.
//!
//! Commands, arguments, variables, headers and addresses may hold secrets, and
//! an error can quote any of them.

use std::{borrow::Cow, collections::HashMap, error::Error as StdError, sync::Arc};

use secrecy::ExposeSecret;

use crate::{
    client_slot::ClientSlot, error::Error, manager::McpManager, registry::McpServerConfig,
    remote::sanitize_url_for_display, types::McpManagerError,
};

const HIDDEN: &str = "[hidden]";
const MAX_CHARS: usize = 500;
/// Shorter values ("1", "true", "prod") are words of any message, not secrets.
const MIN_SECRET_CHARS: usize = 6;
const MIN_RANDOM_CHARS: usize = 24;
const SECRET_NAMES: &[&str] = &[
    "auth",
    "bearer",
    "credential",
    "header",
    "key",
    "pass",
    "pwd",
    "secret",
    "token",
];

impl McpManager {
    /// Keep the reason of a failed start for the status of the server, unless
    /// a stop or another configuration took its place meanwhile.
    pub(crate) async fn record_start_error(
        &self,
        name: &str,
        config: &McpServerConfig,
        slot: &Arc<ClientSlot>,
        error: &Error,
    ) {
        let mut inner = self.inner.write().await;
        let is_current = inner
            .clients
            .get(name)
            .is_some_and(|current| Arc::ptr_eq(current, slot));
        if !is_current {
            return;
        }
        if let Some(text) = describe(error, config, &inner.env_overrides) {
            inner.start_errors.insert(name.to_string(), text);
        }
    }
}

/// The text to keep for `error`, or `None` when the server only waits for a
/// sign-in, which `auth_state` already tells.
fn describe(
    error: &Error,
    config: &McpServerConfig,
    env_overrides: &HashMap<String, String>,
) -> Option<String> {
    if matches!(error, Error::Manager(McpManagerError::OAuthRequired { .. })) {
        return None;
    }
    let mut text = full_message(error);
    for secret in secrets(config, env_overrides) {
        text = text.replace(secret.as_ref(), HIDDEN);
    }
    Some(shorten(hide_unnamed_secrets(&text).trim()))
}

/// The message with its causes: "failed to spawn" alone does not say that the
/// program is missing.
fn full_message(error: &Error) -> String {
    let mut text = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        let cause_text = cause.to_string();
        if !text.contains(&cause_text) {
            text.push_str(": ");
            text.push_str(&cause_text);
        }
        source = cause.source();
    }
    text
}

/// Every value of the configuration that must not be quoted, longest first so
/// that a secret containing another one is hidden whole.
fn secrets<'a>(
    config: &'a McpServerConfig,
    env_overrides: &'a HashMap<String, String>,
) -> Vec<Cow<'a, str>> {
    let mut secrets: Vec<Cow<'a, str>> = Vec::new();
    for value in config.env.values() {
        secrets.push(Cow::Borrowed(value.expose_secret()));
    }
    for value in env_overrides.values() {
        secrets.push(Cow::Borrowed(value));
    }
    for value in config.headers.values() {
        // "Bearer abc": a server may quote the token without its scheme.
        secrets.push(Cow::Borrowed(value.expose_secret()));
        secrets.extend(
            value
                .expose_secret()
                .split_whitespace()
                .skip(1)
                .map(Cow::Borrowed),
        );
    }
    if let Some(secret) = config
        .oauth
        .as_ref()
        .and_then(|oauth| oauth.client_secret.as_ref())
    {
        secrets.push(Cow::Borrowed(secret.expose_secret()));
    }
    if let Some(url) = config
        .url
        .as_ref()
        .and_then(|url| url::Url::parse(url.expose_secret()).ok())
    {
        secrets.extend(
            url.query_pairs()
                .map(|(_, value)| Cow::Owned(value.into_owned())),
        );
        secrets.extend(url.password().map(|value| Cow::Owned(value.to_string())));
    }
    secrets.extend(secret_args(&config.args).into_iter().map(Cow::Borrowed));
    secrets.retain(|secret| secret.chars().count() >= MIN_SECRET_CHARS);
    secrets.sort_by_key(|secret| std::cmp::Reverse(secret.len()));
    secrets
}

/// Values given as `--token x`, `--api-key=x` or `API_KEY=x`.
fn secret_args(args: &[String]) -> Vec<&str> {
    let mut found = Vec::new();
    let mut after_secret_flag = false;
    for arg in args {
        if let Some((name, value)) = arg.split_once('=')
            && names_a_secret(name)
        {
            found.push(value);
            after_secret_flag = false;
        } else if arg.starts_with('-') {
            after_secret_flag = arg == "-H" || names_a_secret(arg);
        } else {
            if after_secret_flag {
                found.push(arg.as_str());
                // `--header "Authorization: Bearer abc"`
                found.extend(arg.split_whitespace().skip(1));
            }
            after_secret_flag = false;
        }
    }
    found
}

fn names_a_secret(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    SECRET_NAMES.iter().any(|word| name.contains(word))
}

/// Catch what the configuration did not name: the credentials and parameters of
/// addresses, and random strings, such as the token a server refused and quotes
/// in its answer.
fn hide_unnamed_secrets(text: &str) -> String {
    let mut shown = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(separator) = rest.find("://") {
        let scheme_start = rest[..separator]
            .trim_end_matches(|c: char| c.is_ascii_alphanumeric() || "+.-".contains(c))
            .len();
        let (before, address) = rest.split_at(scheme_start);
        let end = address
            .find(|c: char| c.is_whitespace() || "\"'`<>\\".contains(c))
            .unwrap_or(address.len());
        let (address, after) = address.split_at(end);
        let core = address.trim_end_matches([',', ';', ':', '.', '(', ')', '[', ']', '{', '}']);
        shown.push_str(&hide_random_strings(before));
        shown.push_str(&hide_in_address(core));
        shown.push_str(&address[core.len()..]);
        rest = after;
    }
    shown.push_str(&hide_random_strings(rest));
    shown
}

fn hide_in_address(address: &str) -> String {
    sanitize_url_for_display(address)
        .split('/')
        .map(hide_random_strings)
        .collect::<Vec<_>>()
        .join("/")
}

fn hide_random_strings(text: &str) -> String {
    text.split_inclusive(|c: char| !is_token_char(c))
        .map(|piece| {
            let word = piece.trim_end_matches(|c: char| !is_token_char(c) || c == '.');
            if is_random(word) {
                Cow::Owned(format!("{HIDDEN}{}", &piece[word.len()..]))
            } else {
                Cow::Borrowed(piece)
            }
        })
        .collect()
}

/// `.` joins the parts of a JWT; `+`, `/` and `%` come with base64, encoded for
/// an address or not.
fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || "-_+/.~%".contains(c)
}

/// Whether `word` looks drawn at random. Paths, host names and versions have
/// the length and the characters of a token, but they are made of words: there,
/// a capital after a small letter, or a digit beside a letter, is rare.
fn is_random(word: &str) -> bool {
    if word.len() < MIN_RANDOM_CHARS {
        return false;
    }
    let has = |kind: fn(&u8) -> bool| word.as_bytes().iter().any(kind);
    if !word.contains(['/', '.', '%']) && has(u8::is_ascii_digit) && has(u8::is_ascii_alphabetic) {
        return true;
    }
    let mut pairs = 0;
    let mut breaks = 0;
    for pair in word.as_bytes().windows(2) {
        let (left, right) = (pair[0], pair[1]);
        if !(left.is_ascii_alphanumeric() && right.is_ascii_alphanumeric()) {
            continue;
        }
        pairs += 1;
        if left.is_ascii_digit() != right.is_ascii_digit()
            || left.is_ascii_lowercase() && right.is_ascii_uppercase()
        {
            breaks += 1;
        }
    }
    breaks * 5 >= pairs && pairs > 0
}

fn shorten(text: &str) -> String {
    if text.chars().count() <= MAX_CHARS {
        return text.to_string();
    }
    let mut short: String = text.chars().take(MAX_CHARS).collect();
    short.push('…');
    short
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, crate::registry::McpRegistry, secrecy::SecretString};

    fn describe_message(message: &str, config: &McpServerConfig) -> String {
        describe(&Error::message(message), config, &HashMap::new()).unwrap()
    }

    #[test]
    fn causes_are_told_once() {
        let missing = std::io::Error::new(std::io::ErrorKind::NotFound, "No such file");
        let error = Error::external("failed to spawn MCP server: nope", missing);
        assert_eq!(
            describe(&error, &McpServerConfig::default(), &HashMap::new()).unwrap(),
            "failed to spawn MCP server: nope: No such file"
        );
    }

    #[test]
    fn waiting_for_a_sign_in_is_not_an_error() {
        let error = Error::from(McpManagerError::OAuthRequired {
            server: "mail".into(),
        });
        assert!(describe(&error, &McpServerConfig::default(), &HashMap::new()).is_none());
    }

    #[test]
    fn values_of_the_configuration_are_hidden() {
        let config = McpServerConfig {
            args: [
                "server.js",
                "--token",
                "tok-in-args",
                "--api-key=key-in-args",
                "--header",
                "Authorization: Bearer header-in-args",
                "DB_PASSWORD=pw-in-args",
            ]
            .map(String::from)
            .to_vec(),
            env: HashMap::from([("ANY".to_string(), SecretString::from("from-the-env"))]),
            headers: HashMap::from([(
                "Authorization".to_string(),
                SecretString::from("Bearer from-a-header"),
            )]),
            url: Some(SecretString::from(
                "https://u:pass-word@x.test/mcp?k=in-query",
            )),
            ..Default::default()
        };
        let error = Error::message(
            "server.js refused tok-in-args key-in-args header-in-args pw-in-args from-the-env \
             from-a-header pass-word in-query override-value",
        );
        let overrides = HashMap::from([("X".to_string(), "override-value".to_string())]);
        let text = describe(&error, &config, &overrides).unwrap();
        assert_eq!(text, format!("server.js refused {}", [HIDDEN; 9].join(" ")));
    }

    #[test]
    fn short_values_do_not_eat_the_message() {
        let config = McpServerConfig {
            env: HashMap::from([("DEBUG".to_string(), SecretString::from("1"))]),
            ..Default::default()
        };
        assert_eq!(describe_message("exit code 1", &config), "exit code 1");
    }

    #[test]
    fn addresses_lose_their_credentials_and_parameters() {
        for (message, expected) in [
            (
                "error sending request for url (https://x.test/mcp?key=abc), then gave up",
                "error sending request for url (https://x.test/mcp?key=[REDACTED]), then gave up",
            ),
            (
                r#"{"url":"https://x.test/mcp?key=abc","tries":3}"#,
                r#"{"url":"https://x.test/mcp?key=[REDACTED]","tries":3}"#,
            ),
            (
                "cannot connect to postgres://notes:hunter2@db.test/notes.",
                "cannot connect to postgres://redacted@db.test/notes.",
            ),
            (
                "no answer from https://x.test/a1b2c3d4a1b2c3d4a1b2c3d4/mcp: timed out",
                "no answer from https://x.test/[hidden]/mcp: timed out",
            ),
        ] {
            assert_eq!(
                describe_message(message, &McpServerConfig::default()),
                expected
            );
        }
    }

    #[test]
    fn tokens_of_any_usual_shape_are_hidden() {
        let hexadecimal = "a1b2c3d4".repeat(4);
        for token in [
            hexadecimal.as_str(),
            // A JWT, then base64 without and with padding, and as a URL has it.
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "Zm9vYmFyOmJhcmZvbw+Zm9vYmFy/OmJhcmZvb3F1eA",
            "q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQ",
            "Zm9vYmFyOmJh%2FcmZvbzpxdXV4Zm9v%2BYmFy",
            // An opaque access token with a prefix.
            "ya29.a0AfB7byC3dK9mQz1XvR5tLpW8sN2hJ4gF6uE",
        ] {
            for (before, after) in [
                ("HTTP 401: invalid token ", ""),
                ("HTTP 401: invalid token ", "."),
                ("refused token=", ", try again"),
                ("refused key=", "=="),
                (r#"HTTP 403: {"error":"denied","token":""#, r#"","code":7}"#),
            ] {
                let message = format!("{before}{token}{after}");
                assert_eq!(
                    describe_message(&message, &McpServerConfig::default()),
                    format!("{before}{HIDDEN}{after}")
                );
            }
        }
    }

    #[test]
    fn paths_names_and_versions_stay_readable() {
        for message in [
            "failed to spawn MCP server: /opt/homebrew/lib/node_modules/mcp-server-2025",
            "failed to spawn MCP server: /Applications/IntelliJIDEA.app/Contents/MacOS/idea",
            "no such file: /Users/me/.npm/_npx/15b07286cbcc3329/node_modules/.bin/mcp-notes",
            "no such file: /usr/lib/python3.12/site-packages/x86_64/notes",
            r"no such file: C:\Users\me\AppData\Roaming\npm\node_modules\notes\index.js",
            "Cannot find module '@modelcontextprotocol/server-filesystem/dist/index.js'",
            "HttpSseTransport/StreamableHttpServerTransportError: ERR_MODULE_NOT_FOUND",
            "mcp.eu-west-3.notes.example.com refused the connection (os error 61)",
        ] {
            assert_eq!(
                describe_message(message, &McpServerConfig::default()),
                message
            );
        }
    }

    async fn manager_with(config: McpServerConfig) -> (tempfile::TempDir, McpManager) {
        let dir = tempfile::tempdir().unwrap();
        let mut registry = McpRegistry::load(&dir.path().join("mcp-servers.toml")).unwrap();
        registry.add("broken".to_string(), config).unwrap();
        (dir, McpManager::new(registry))
    }

    async fn last_error(manager: &McpManager) -> Option<String> {
        manager.status("broken").await.unwrap().last_error
    }

    #[tokio::test]
    async fn a_failed_start_stays_in_the_status_until_the_server_is_stopped() {
        let (_dir, manager) = manager_with(McpServerConfig {
            command: "/nonexistent/antre-mcp-test-binary".into(),
            args: vec!["--token".into(), "tok-in-args".into()],
            ..Default::default()
        })
        .await;
        assert_eq!(last_error(&manager).await, None);

        assert!(manager.start_enabled().await.is_empty());
        let text = last_error(&manager).await.unwrap();
        assert!(
            text.contains("/nonexistent/antre-mcp-test-binary"),
            "{text}"
        );
        let status = manager.status("broken").await.unwrap();
        assert!(status.enabled);
        assert_eq!(status.state, "stopped");
        let wire = serde_json::to_value(&status).unwrap();
        assert_eq!(wire["last_error"], text);

        manager.disable_server("broken").await.unwrap();
        assert_eq!(last_error(&manager).await, None);
        let status = manager.status("broken").await.unwrap();
        assert!(
            serde_json::to_value(&status)
                .unwrap()
                .get("last_error")
                .is_none()
        );
    }

    #[tokio::test]
    async fn the_error_of_a_start_that_was_replaced_is_dropped() {
        let (_dir, manager) = manager_with(McpServerConfig::default()).await;
        let stale = Arc::new(ClientSlot::empty());
        manager
            .record_start_error(
                "broken",
                &McpServerConfig::default(),
                &stale,
                &Error::message("too late"),
            )
            .await;
        assert_eq!(last_error(&manager).await, None);
    }

    #[tokio::test]
    async fn servers_are_listed_by_name() {
        let (_dir, manager) = manager_with(McpServerConfig::default()).await;
        for name in ["zulu", "alpha", "mike"] {
            manager
                .add_server(name.to_string(), McpServerConfig::default(), false)
                .await
                .unwrap();
        }
        let names: Vec<String> = manager
            .status_all()
            .await
            .into_iter()
            .map(|status| status.name)
            .collect();
        assert_eq!(names, ["alpha", "broken", "mike", "zulu"]);
    }

    #[test]
    fn long_answers_are_cut() {
        let text = describe_message(&"word ".repeat(400), &McpServerConfig::default());
        assert_eq!(text.chars().count(), MAX_CHARS + 1);
        assert!(text.ends_with('…'));
    }
}
