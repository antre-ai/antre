//! The app's own page (`pages/`), where a server is reached or chosen. It is
//! the only one with Tauri IPC: Tauri refuses the commands of any other page
//! (`capabilities/local.json`), and each command checks its caller again.

use {
    serde::Serialize,
    tauri::{Manager, WebviewWindow},
    url::Url,
};

use crate::remote_url::AddressError;

/// Its list of servers. Daemon pages may navigate here; with `&forget` the
/// page then asks whether to forget the current server.
pub const SERVERS_URL: &str = if cfg!(any(target_os = "android", windows)) {
    "http://tauri.localhost/index.html?change"
} else {
    "tauri://localhost/index.html?change"
};

/// What the page is told when a command fails.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "code", content = "message", rename_all = "lowercase")]
pub enum PageError {
    /// The daemon cannot be reached, or did not start.
    #[cfg_attr(mobile, allow(dead_code))]
    Unreachable(String),
    Other(String),
    #[serde(untagged)]
    Address {
        code: AddressError,
    },
}

impl From<AddressError> for PageError {
    fn from(code: AddressError) -> Self {
        Self::Address { code }
    }
}

impl From<anyhow::Error> for PageError {
    fn from(error: anyhow::Error) -> Self {
        tracing::error!(
            error = format!("{error:#}"),
            "a command of the app's page failed"
        );
        Self::Other(format!("{error:#}"))
    }
}

fn is_own(page: &Url, dev_server: Option<&Url>) -> bool {
    let same = |own: &Url| {
        page.scheme() == own.scheme() && page.host() == own.host() && page.port() == own.port()
    };
    Url::parse(SERVERS_URL).is_ok_and(|own| same(&own)) || dev_server.is_some_and(same)
}

/// Refuses a command that does not come from the app's own page.
pub fn check_caller(window: &WebviewWindow) -> Result<(), PageError> {
    let dev_server = window
        .config()
        .build
        .dev_url
        .as_ref()
        .filter(|_| tauri::is_dev());
    if window.url().is_ok_and(|page| is_own(&page, dev_server)) {
        return Ok(());
    }
    tracing::warn!("refused a command from a page that is not the app's");
    Err(PageError::Other("not allowed from this page".to_owned()))
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_app_page_is_its_own() {
        let own = |page: &str| is_own(&Url::parse(page).unwrap(), None);
        assert!(own(SERVERS_URL));
        assert!(own(&SERVERS_URL.replace("?change", "")));
        for page in [
            "https://box.example/index.html?change",
            "http://tauri.localhost.evil.example/",
            "http://tauri.localhost:8080/",
            "tauri://evil/index.html",
            "http://localhost/index.html",
            "about:blank",
        ] {
            assert!(!own(page), "{page}");
        }
        let dev = Url::parse("http://127.0.0.1:1430/").unwrap();
        assert!(is_own(&dev, Some(&dev)));
        assert!(!is_own(
            &Url::parse("http://127.0.0.1:1431/").unwrap(),
            Some(&dev)
        ));
    }

    #[test]
    fn errors_carry_a_code_for_the_page() {
        let json = |error: PageError| serde_json::to_value(error).unwrap();
        assert_eq!(
            json(AddressError::Insecure.into()),
            serde_json::json!({ "code": "insecure" })
        );
        assert_eq!(
            json(PageError::Unreachable("no".into())),
            serde_json::json!({ "code": "unreachable", "message": "no" })
        );
    }
}
