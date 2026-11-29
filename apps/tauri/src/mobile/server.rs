//! The daemon the app is connected to: typed once, kept in the app's config
//! directory (an address, not a secret), and checked before every page the
//! app treats as the daemon's.

use std::path::Path;

use {
    anyhow::Context,
    serde::{Deserialize, Serialize},
    url::Url,
};

use crate::remote_url;

const FILE: &str = "server.json";

#[derive(Debug, Serialize, Deserialize)]
struct SavedServer {
    url: Url,
}

/// Normalise what the user typed: `https://` is assumed, query and fragment
/// are dropped, and the path ends with `/` so relative joins stay under it.
pub fn normalize(input: &str) -> anyhow::Result<Url> {
    let input = input.trim();
    anyhow::ensure!(!input.is_empty(), "enter your Antre server's address");
    let with_scheme = if input.contains("://") {
        input.to_owned()
    } else {
        format!("https://{input}")
    };
    let mut url = remote_url::parse(&with_scheme)?;
    anyhow::ensure!(
        url.username().is_empty() && url.password().is_none(),
        "the address must not contain a user name or password"
    );
    url.set_query(None);
    url.set_fragment(None);
    if !url.path().ends_with('/') {
        let path = format!("{}/", url.path());
        url.set_path(&path);
    }
    Ok(url)
}

pub fn load(dir: &Path) -> Option<Url> {
    let text = std::fs::read_to_string(dir.join(FILE)).ok()?;
    let saved: SavedServer = serde_json::from_str(&text).ok()?;
    normalize(saved.url.as_str()).ok()
}

pub fn save(dir: &Path, url: &Url) -> anyhow::Result<()> {
    std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let text = serde_json::to_string(&SavedServer { url: url.clone() })?;
    std::fs::write(dir.join(FILE), text).context("saving the server address")
}

pub fn forget(dir: &Path) {
    let _ = std::fs::remove_file(dir.join(FILE));
}

/// Whether `page` is served by the daemon at `server` (same origin, under
/// its path). Only those pages get the session restored, the push
/// registration and the presence reports.
#[must_use]
pub fn serves(server: &Url, page: &Url) -> bool {
    page.origin() == server.origin() && page.path().starts_with(server.path())
}

/// The daemon's sign-in page, where there is no session yet.
#[must_use]
pub fn is_sign_in(server: &Url, page: &Url) -> bool {
    serves(server, page)
        && server
            .join("login")
            .is_ok_and(|login| login.path() == page.path())
}

/// Where a tapped notification leads: a path on the daemon, never another
/// origin.
#[must_use]
pub fn notification_target(server: &Url, path: Option<&str>) -> Url {
    path.filter(|path| path.starts_with('/') && !path.starts_with("//"))
        .and_then(|path| server.join(path.trim_start_matches('/')).ok())
        .filter(|target| serves(server, target))
        .unwrap_or_else(|| server.clone())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn typed_addresses_are_normalised() {
        assert_eq!(
            normalize("box.example").unwrap().as_str(),
            "https://box.example/"
        );
        assert_eq!(
            normalize(" https://box.example:8443/antre?x=1#y ")
                .unwrap()
                .as_str(),
            "https://box.example:8443/antre/"
        );
        assert_eq!(
            normalize("http://localhost:13131").unwrap().as_str(),
            "http://localhost:13131/"
        );
    }

    #[test]
    fn unsafe_or_empty_addresses_are_refused() {
        assert!(normalize("").is_err());
        assert!(normalize("http://box.example").is_err());
        assert!(normalize("https://me:secret@box.example").is_err());
        assert!(normalize("javascript:alert(1)").is_err());
    }

    #[test]
    fn the_address_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        assert!(load(dir.path()).is_none());
        let server = normalize("box.example/antre").unwrap();
        save(dir.path(), &server).unwrap();
        assert_eq!(load(dir.path()), Some(server));
        forget(dir.path());
        assert!(load(dir.path()).is_none());
    }

    #[test]
    fn a_corrupt_file_reads_as_no_server() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), "{not json").unwrap();
        assert!(load(dir.path()).is_none());
    }

    #[test]
    fn only_the_daemon_pages_count_as_the_daemon() {
        let server = url("https://box.example/antre/");
        assert!(serves(
            &server,
            &url("https://box.example/antre/chats/main")
        ));
        assert!(!serves(&server, &url("https://box.example/other")));
        assert!(!serves(&server, &url("https://evil.example/antre/")));
        assert!(!serves(&server, &url("http://box.example/antre/")));
        assert!(!serves(&server, &url("tauri://localhost/index.html")));
    }

    #[test]
    fn the_sign_in_page_is_recognised() {
        let server = url("https://box.example/");
        assert!(is_sign_in(&server, &url("https://box.example/login?pair")));
        assert!(!is_sign_in(&server, &url("https://box.example/chats/main")));
    }

    #[test]
    fn notifications_only_open_daemon_paths() {
        let server = url("https://box.example/antre/");
        assert_eq!(
            notification_target(&server, Some("/chats/main")).as_str(),
            "https://box.example/antre/chats/main"
        );
        assert_eq!(notification_target(&server, None), server);
        assert_eq!(
            notification_target(&server, Some("//evil.example/x")),
            server
        );
        assert_eq!(
            notification_target(&server, Some("https://evil.example/")),
            server
        );
        assert_eq!(notification_target(&server, Some("/../../etc")), server);
    }
}
