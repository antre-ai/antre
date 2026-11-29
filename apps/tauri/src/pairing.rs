//! The daemon's device pairing page, opened by the desktop and mobile shells
//! so a new device signs in with a short code instead of a password
//! (docs/src/device-pairing.md).

use url::Url;

/// How the daemon labels the session in Settings → Devices.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeviceKind {
    #[cfg_attr(not(desktop), allow(dead_code))]
    Desktop,
    #[cfg_attr(not(mobile), allow(dead_code))]
    Mobile,
}

impl DeviceKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Desktop => "desktop",
            Self::Mobile => "mobile",
        }
    }
}

/// The daemon's sign-in page with its pairing panel open, the session named
/// `device_name`. Already signed-in devices are sent on to the app.
pub fn pairing_url(base: &Url, device_name: &str, kind: DeviceKind) -> anyhow::Result<Url> {
    let mut url = base.join("login")?;
    url.query_pairs_mut()
        .append_pair("pair", "")
        .append_pair("device_name", device_name)
        .append_pair("device_kind", kind.as_str());
    Ok(url)
}

/// "Antre desktop on macOS", "Antre on iPhone"…
pub fn device_name(os: &str) -> String {
    match os {
        "macos" => "Antre desktop on macOS".to_owned(),
        "linux" => "Antre desktop on Linux".to_owned(),
        "windows" => "Antre desktop on Windows".to_owned(),
        "ios" => "Antre on iPhone".to_owned(),
        "android" => "Antre on Android".to_owned(),
        other => format!("Antre desktop on {other}"),
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn query(url: &Url) -> Vec<(String, String)> {
        url.query_pairs().into_owned().collect()
    }

    #[test]
    fn the_pairing_url_opens_the_pairing_panel() {
        let base = Url::parse("https://box.example:8443/").unwrap();
        let url = pairing_url(&base, "Antre desktop on macOS", DeviceKind::Desktop).unwrap();
        assert_eq!(url.path(), "/login");
        let query = query(&url);
        assert!(query.contains(&("pair".into(), String::new())));
        assert!(query.contains(&("device_kind".into(), "desktop".into())));
        assert!(query.contains(&("device_name".into(), "Antre desktop on macOS".into())));
    }

    #[test]
    fn a_daemon_under_a_path_keeps_its_prefix() {
        let base = Url::parse("https://box.example/antre/").unwrap();
        let url = pairing_url(&base, "Antre on iPhone", DeviceKind::Mobile).unwrap();
        assert_eq!(url.path(), "/antre/login");
        assert!(query(&url).contains(&("device_kind".into(), "mobile".into())));
    }

    #[test]
    fn device_names_spell_the_system_properly() {
        assert_eq!(device_name("macos"), "Antre desktop on macOS");
        assert_eq!(device_name("ios"), "Antre on iPhone");
        assert_eq!(device_name("android"), "Antre on Android");
        assert_eq!(device_name("freebsd"), "Antre desktop on freebsd");
    }
}
