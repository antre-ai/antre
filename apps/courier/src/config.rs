//! Command line and environment configuration.

use {
    crate::{
        apns::{self, ApnsClient, ApnsConfig},
        fcm::{self, FcmClient, FcmConfig, ServiceAccount},
        rate_limit::RateLimiter,
        server::{Limits, Relay},
        token::{RegistrationPolicy, TokenAuthority},
        unifiedpush::UnifiedPushClient,
    },
    anyhow::{Context, Result},
    clap::Parser,
    std::{
        collections::HashSet,
        net::{IpAddr, SocketAddr},
        path::{Path, PathBuf},
        time::Duration,
    },
};

/// Upper bound on tracked rate-limit keys (IPs or daemons) per limiter.
const MAX_RATE_LIMIT_KEYS: usize = 100_000;
const UPSTREAM_TIMEOUT: Duration = Duration::from_secs(15);

/// Privacy-preserving push relay for Antre daemons.
///
/// Forwards end-to-end encrypted pushes to APNS, FCM and UnifiedPush
/// distributors. Stores no message and logs no device identifier.
#[derive(Parser, Debug)]
#[command(version)]
pub struct Args {
    #[arg(long, env = "COURIER_BIND", default_value = "0.0.0.0")]
    pub bind: IpAddr,

    #[arg(long, env = "COURIER_PORT", default_value_t = 8090)]
    pub port: u16,

    /// File holding the secret daemon tokens are signed with (32+ bytes).
    /// Replacing it revokes every daemon token.
    #[arg(long, env = "COURIER_TOKEN_SECRET_FILE")]
    pub token_secret_file: PathBuf,

    /// One registration key per line. When set, only daemons presenting
    /// one of them can register; removing a key revokes its daemons.
    /// Without it, registration is open and rate limited per IP.
    #[arg(long, env = "COURIER_REGISTRATION_KEYS_FILE")]
    pub registration_keys_file: Option<PathBuf>,

    /// One revoked daemon id per line.
    #[arg(long, env = "COURIER_REVOKED_DAEMONS_FILE")]
    pub revoked_daemons_file: Option<PathBuf>,

    /// Take the client address from the last `X-Forwarded-For` entry. Only
    /// behind a reverse proxy that sets that header.
    #[arg(long, env = "COURIER_TRUST_FORWARDED_FOR")]
    pub trust_forwarded_for: bool,

    #[arg(
        long,
        env = "COURIER_REGISTRATIONS_PER_HOUR_PER_IP",
        default_value_t = 10
    )]
    pub registrations_per_hour_per_ip: u32,

    #[arg(
        long,
        env = "COURIER_PUSHES_PER_MINUTE_PER_DAEMON",
        default_value_t = 120
    )]
    pub pushes_per_minute_per_daemon: u32,

    #[arg(long, env = "COURIER_PUSHES_PER_MINUTE_PER_IP", default_value_t = 600)]
    pub pushes_per_minute_per_ip: u32,

    /// APNS `.p8` key from App Store Connect. APNS is disabled without it.
    #[arg(long, env = "COURIER_APNS_KEY_PATH", requires_all = ["apns_key_id", "apns_team_id", "apns_topic"])]
    pub apns_key_path: Option<PathBuf>,

    #[arg(long, env = "COURIER_APNS_KEY_ID")]
    pub apns_key_id: Option<String>,

    #[arg(long, env = "COURIER_APNS_TEAM_ID")]
    pub apns_team_id: Option<String>,

    /// iOS app bundle identifier.
    #[arg(long, env = "COURIER_APNS_TOPIC")]
    pub apns_topic: Option<String>,

    /// Placeholder text iOS shows if the app cannot decrypt in time.
    #[arg(long, env = "COURIER_APNS_ALERT_TEXT", default_value = "New message")]
    pub apns_alert_text: String,

    /// Google service account JSON with the Firebase Messaging role. FCM is
    /// disabled without it.
    #[arg(long, env = "COURIER_FCM_SERVICE_ACCOUNT_PATH")]
    pub fcm_service_account_path: Option<PathBuf>,

    /// Do not deliver to UnifiedPush endpoints.
    #[arg(long, env = "COURIER_DISABLE_UNIFIED_PUSH")]
    pub disable_unified_push: bool,
}

impl Args {
    #[must_use]
    pub fn listen_addr(&self) -> SocketAddr {
        SocketAddr::new(self.bind, self.port)
    }

    pub fn build_relay(&self) -> Result<Relay> {
        let secret = read_trimmed(&self.token_secret_file).context("reading token secret")?;
        let policy = match &self.registration_keys_file {
            Some(path) => {
                let keys = std::fs::read_to_string(path)
                    .with_context(|| format!("reading {}", path.display()))?;
                let policy = RegistrationPolicy::from_keys(keys.lines());
                if matches!(&policy, RegistrationPolicy::Keys(keys) if keys.is_empty()) {
                    anyhow::bail!("{} contains no registration key", path.display());
                }
                policy
            },
            None => RegistrationPolicy::Open,
        };
        let revoked = match &self.revoked_daemons_file {
            Some(path) => std::fs::read_to_string(path)
                .with_context(|| format!("reading {}", path.display()))?
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty() && !line.starts_with('#'))
                .map(str::to_string)
                .collect(),
            None => HashSet::new(),
        };
        let tokens = TokenAuthority::new(secret.into_bytes(), policy, revoked)?;

        let http = reqwest::Client::builder()
            .timeout(UPSTREAM_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let apns = self
            .apns_config()?
            .map(|config| ApnsClient::new(config, http.clone()))
            .transpose()?;
        let fcm = self
            .fcm_service_account_path
            .as_deref()
            .map(|path| -> Result<FcmClient> {
                let raw =
                    std::fs::read(path).with_context(|| format!("reading {}", path.display()))?;
                let service_account: ServiceAccount =
                    serde_json::from_slice(&raw).context("parsing the FCM service account")?;
                FcmClient::new(
                    FcmConfig {
                        service_account,
                        api_base: fcm::API_BASE.to_string(),
                    },
                    http.clone(),
                )
            })
            .transpose()?;
        let unified_push = if self.disable_unified_push {
            None
        } else {
            Some(UnifiedPushClient::new()?)
        };

        let minute = Duration::from_secs(60);
        Ok(Relay {
            tokens,
            apns,
            fcm,
            unified_push,
            limits: Limits {
                register_per_ip: RateLimiter::new(
                    self.registrations_per_hour_per_ip,
                    minute * 60,
                    MAX_RATE_LIMIT_KEYS,
                ),
                push_per_daemon: RateLimiter::new(
                    self.pushes_per_minute_per_daemon,
                    minute,
                    MAX_RATE_LIMIT_KEYS,
                ),
                push_per_ip: RateLimiter::new(
                    self.pushes_per_minute_per_ip,
                    minute,
                    MAX_RATE_LIMIT_KEYS,
                ),
            },
            trust_forwarded_for: self.trust_forwarded_for,
        })
    }

    fn apns_config(&self) -> Result<Option<ApnsConfig>> {
        let Some(path) = &self.apns_key_path else {
            return Ok(None);
        };
        let required = |value: &Option<String>, name: &str| {
            value
                .clone()
                .with_context(|| format!("--{name} is required with --apns-key-path"))
        };
        Ok(Some(ApnsConfig {
            key_pem: std::fs::read(path).with_context(|| format!("reading {}", path.display()))?,
            key_id: required(&self.apns_key_id, "apns-key-id")?,
            team_id: required(&self.apns_team_id, "apns-team-id")?,
            topic: required(&self.apns_topic, "apns-topic")?,
            alert_text: self.apns_alert_text.clone(),
            production_url: apns::PRODUCTION_URL.to_string(),
            sandbox_url: apns::SANDBOX_URL.to_string(),
        }))
    }
}

fn read_trimmed(path: &Path) -> Result<String> {
    Ok(std::fs::read_to_string(path)
        .with_context(|| format!("reading {}", path.display()))?
        .trim()
        .to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, std::io::Write};

    fn file(contents: &str) -> tempfile::NamedTempFile {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        file.write_all(contents.as_bytes()).unwrap();
        file
    }

    fn args(extra: &[&str]) -> Result<Args, clap::Error> {
        let mut argv = vec!["antre-courier"];
        argv.extend_from_slice(extra);
        Args::try_parse_from(argv)
    }

    #[test]
    fn minimal_relay_serves_unified_push_only() {
        let secret = file(&"s".repeat(40));
        let relay = args(&["--token-secret-file", secret.path().to_str().unwrap()])
            .unwrap()
            .build_relay()
            .unwrap();
        assert!(relay.apns.is_none());
        assert!(relay.fcm.is_none());
        assert!(relay.unified_push.is_some());
        assert!(relay.tokens.is_open());
    }

    #[test]
    fn short_secret_and_empty_key_files_are_refused() {
        let short = file("too-short");
        assert!(
            args(&["--token-secret-file", short.path().to_str().unwrap()])
                .unwrap()
                .build_relay()
                .is_err()
        );

        let secret = file(&"s".repeat(40));
        let keys = file("# no keys yet\n\n");
        assert!(
            args(&[
                "--token-secret-file",
                secret.path().to_str().unwrap(),
                "--registration-keys-file",
                keys.path().to_str().unwrap(),
            ])
            .unwrap()
            .build_relay()
            .is_err()
        );
    }

    #[test]
    fn apns_needs_its_companion_flags() {
        assert!(args(&["--token-secret-file", "/x", "--apns-key-path", "/k.p8"]).is_err());
    }

    #[test]
    fn registration_keys_close_registration() {
        let secret = file(&"s".repeat(40));
        let keys = file("invite-1\n");
        let relay = args(&[
            "--token-secret-file",
            secret.path().to_str().unwrap(),
            "--registration-keys-file",
            keys.path().to_str().unwrap(),
            "--disable-unified-push",
        ])
        .unwrap()
        .build_relay()
        .unwrap();
        assert!(!relay.tokens.is_open());
        assert!(relay.unified_push.is_none());
    }
}
