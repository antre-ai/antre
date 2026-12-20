//! Script run in every daemon page before its own: it tells the page that
//! the app shows it, and keeps a way to the servers on the sign-in page.
//!
//! The page is not trusted: nothing secret here.

use crate::{own_page::SERVERS_URL, pairing};

/// Release builds carry the version of the daemon released with them.
const VERSION: &str = match option_env!("ANTRE_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};

/// "Change server", in the languages of the web UI.
const CHANGE_SERVER: &str =
    r#"{ en: "Change server", fr: "Changer de serveur", zh: "更换服务器", "zh-tw": "更換伺服器" }"#;

/// `members` is a JavaScript object: what one kind of app adds to
/// `window.__ANTRE_APP__`. It does nothing on the app's own page.
pub fn init_script(platform: &str, members: &str) -> anyhow::Result<String> {
    let app = serde_json::json!({
        "platform": platform,
        "deviceName": pairing::device_name(platform),
        "version": VERSION,
        "serversUrl": SERVERS_URL,
    });
    let servers_url = serde_json::to_string(SERVERS_URL)?;
    Ok(format!(
        r#"(() => {{
  if (location.protocol !== "https:" && location.protocol !== "http:") return;
  if (location.hostname === "tauri.localhost") return;
  const markPage = () => document.documentElement?.classList.add("antre-app");
  markPage();
  addEventListener("DOMContentLoaded", markPage);
  window.__ANTRE_APP__ = Object.freeze({{ ...{app}, ...{members} }});
  if (!location.pathname.endsWith("/login")) return;
  addEventListener("DOMContentLoaded", () => {{
    const names = {CHANGE_SERVER};
    const language = navigator.language.toLowerCase();
    const traditional = /^zh\b.*(tw|hk|mo|hant)/.test(language);
    const change = document.createElement("a");
    change.href = {servers_url};
    change.textContent = names[traditional ? "zh-tw" : language.split("-")[0]] ?? names.en;
    change.className = "antre-app-change-server";
    change.style.cssText = "position:fixed;top:calc(env(safe-area-inset-top) + 4px);right:calc(env(safe-area-inset-right) + 8px);z-index:1000;display:flex;align-items:center;min-height:44px;padding:0 8px;font:500 14px/20px var(--font-display, system-ui);color:var(--lake, inherit);text-decoration:none";
    document.body.append(change);
  }});
}})();"#
    ))
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_learns_about_the_app() {
        let script = init_script("macos", "{}").unwrap();
        for part in [
            r#""platform":"macos""#,
            r#""deviceName":"Antre desktop on macOS""#,
            &format!(r#""version":"{VERSION}""#),
            &format!(r#""serversUrl":"{SERVERS_URL}""#),
        ] {
            assert!(script.contains(part), "{part}");
        }
        assert!(!script.contains("startPresence"));
    }
}
