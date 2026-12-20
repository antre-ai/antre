//! Fail-closed guard against exposing the gateway to the public internet with
//! no way for a remote visitor to authenticate.
//!
//! Antre can publish itself through ngrok, Cloudflare Tunnel or Tailscale
//! Funnel. If one of those is enabled while authentication is turned off, or
//! while the credential store holds no password, passkey or API key, the
//! gateway would serve an unauthenticated instance to the internet. The
//! gateway refuses to start in that state and tells the operator how to
//! configure authentication.

use antre_config::AntreConfig;

/// A way the gateway can be reached from the public internet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PublicExposure {
    /// ngrok HTTPS tunnel (`[ngrok] enabled = true`).
    Ngrok,
    /// Cloudflare Tunnel (`[cloudflare_tunnel] enabled = true`).
    CloudflareTunnel,
    /// Tailscale Funnel (`[tailscale] mode = "funnel"`).
    TailscaleFunnel,
}

impl PublicExposure {
    /// Human-readable name used in operator-facing messages.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Ngrok => "ngrok tunnel",
            Self::CloudflareTunnel => "Cloudflare Tunnel",
            Self::TailscaleFunnel => "Tailscale Funnel",
        }
    }

    /// Command or config change that turns this exposure off.
    #[must_use]
    pub fn disable_hint(self) -> &'static str {
        match self {
            Self::Ngrok => "set `[ngrok] enabled = false`",
            Self::CloudflareTunnel => "run `antre cloudflare-tunnel disable`",
            Self::TailscaleFunnel => "run `antre tailscale disable`",
        }
    }
}

/// Public exposures that the configuration currently enables.
///
/// Tailscale *Serve* and NetBird are tailnet/mesh-private, not public-internet
/// exposure, so they are deliberately excluded. A non-loopback `[server] bind`
/// is also excluded: reverse-proxy deployments bind publicly on purpose and
/// delegate authentication to the proxy.
#[must_use]
pub fn enabled_public_exposures(config: &AntreConfig) -> Vec<PublicExposure> {
    let mut out = Vec::new();
    if config.ngrok.enabled {
        out.push(PublicExposure::Ngrok);
    }
    if config.cloudflare_tunnel.enabled {
        out.push(PublicExposure::CloudflareTunnel);
    }
    if config.tailscale.mode.trim().eq_ignore_ascii_case("funnel") {
        out.push(PublicExposure::TailscaleFunnel);
    }
    out
}

/// Whether a remote visitor could possibly authenticate.
///
/// Authentication must be enabled *and* at least one credential must exist.
/// When auth is disabled the middleware refuses every remote request and
/// pushes visitors into the setup-code onboarding flow, so a public tunnel
/// would hand the instance to whoever reaches it first.
#[must_use]
pub fn remote_auth_possible(
    auth_disabled: bool,
    has_password: bool,
    has_passkeys: bool,
    has_api_keys: bool,
) -> bool {
    !auth_disabled && (has_password || has_passkeys || has_api_keys)
}

/// Error returned when a public exposure is enabled with no usable auth.
#[derive(Debug, Clone, thiserror::Error)]
#[error(
    "refusing to start: {exposures} would expose this gateway to the public internet, but no \
     authentication is configured. Set a password or passkey in Settings › Authentication, or \
     create an API key with `antre auth create-api-key`, then start again — or keep it local by \
     turning the exposure off ({disable_hints})."
)]
pub struct ExposureWithoutAuth {
    /// Comma-separated labels of the active public exposures.
    pub exposures: String,
    /// Comma-separated hints for turning each exposure off.
    pub disable_hints: String,
}

/// Fail-closed guard: refuse a public exposure when no remote visitor could
/// authenticate.
///
/// Returns `Ok(())` when nothing is exposed publicly, or when a remote visitor
/// could authenticate. A credential-store read that fails should be passed in
/// as `false`, which errs toward refusing to expose.
pub fn ensure_exposure_is_authenticated(
    config: &AntreConfig,
    auth_disabled: bool,
    has_password: bool,
    has_passkeys: bool,
    has_api_keys: bool,
) -> Result<(), ExposureWithoutAuth> {
    let exposures = enabled_public_exposures(config);
    if exposures.is_empty()
        || remote_auth_possible(auth_disabled, has_password, has_passkeys, has_api_keys)
    {
        return Ok(());
    }
    Err(ExposureWithoutAuth {
        exposures: join(exposures.iter().map(|exposure| exposure.label())),
        disable_hints: join(exposures.iter().map(|exposure| exposure.disable_hint())),
    })
}

fn join<'a>(parts: impl Iterator<Item = &'a str>) -> String {
    parts.collect::<Vec<_>>().join(", ")
}

#[cfg(test)]
mod tests {
    #![allow(clippy::expect_used, clippy::unwrap_used)]

    use super::*;

    fn config_with(ngrok: bool, cloudflare: bool, tailscale_mode: &str) -> AntreConfig {
        let mut config = AntreConfig::default();
        config.ngrok.enabled = ngrok;
        config.cloudflare_tunnel.enabled = cloudflare;
        config.tailscale.mode = tailscale_mode.to_string();
        config
    }

    #[test]
    fn no_exposure_enabled_is_always_allowed() {
        let config = config_with(false, false, "off");
        // Even with no credentials at all, a purely local gateway is fine.
        assert!(ensure_exposure_is_authenticated(&config, true, false, false, false).is_ok());
        assert!(enabled_public_exposures(&config).is_empty());
    }

    #[test]
    fn tailscale_serve_is_not_public_exposure() {
        let config = config_with(false, false, "serve");
        assert!(enabled_public_exposures(&config).is_empty());
        assert!(ensure_exposure_is_authenticated(&config, false, false, false, false).is_ok());
    }

    #[test]
    fn exposure_without_any_credential_is_refused() {
        for config in [
            config_with(true, false, "off"),
            config_with(false, true, "off"),
            config_with(false, false, "funnel"),
            config_with(false, false, "Funnel"),
        ] {
            let result = ensure_exposure_is_authenticated(&config, false, false, false, false);
            assert!(result.is_err(), "expected refusal for {config:?}");
        }
    }

    #[test]
    fn exposure_with_a_password_is_allowed() {
        let config = config_with(true, false, "off");
        assert!(ensure_exposure_is_authenticated(&config, false, true, false, false).is_ok());
    }

    #[test]
    fn exposure_with_only_a_passkey_or_api_key_is_allowed() {
        let config = config_with(false, true, "off");
        assert!(ensure_exposure_is_authenticated(&config, false, false, true, false).is_ok());
        assert!(ensure_exposure_is_authenticated(&config, false, false, false, true).is_ok());
    }

    #[test]
    fn disabled_auth_is_refused_even_with_a_stored_credential() {
        // A stored password is useless to a remote visitor while auth is off:
        // the middleware refuses remote requests and routes them to setup.
        let config = config_with(true, false, "off");
        let result = ensure_exposure_is_authenticated(&config, true, true, true, true);
        assert!(result.is_err());
    }

    #[test]
    fn error_message_names_exposures_and_how_to_disable_them() {
        let config = config_with(true, true, "funnel");
        let error = ensure_exposure_is_authenticated(&config, false, false, false, false)
            .expect_err("should refuse");
        let message = error.to_string();
        assert!(message.contains("ngrok tunnel"), "{message}");
        assert!(message.contains("Cloudflare Tunnel"), "{message}");
        assert!(message.contains("Tailscale Funnel"), "{message}");
        assert!(
            message.contains("antre cloudflare-tunnel disable"),
            "{message}"
        );
        assert!(message.contains("Settings › Authentication"), "{message}");
    }
}
