//! The device session from pairing: the daemon's session cookie.
//!
//! The web view keeps it in its own store; on iOS the app also copies it to
//! the Keychain and puts it back when the store has lost it (cleared web
//! data, a new web view container), so the phone stays paired.

use {
    cookie::{Cookie, SameSite, time::Duration},
    url::Url,
};

/// The daemon's session lifetime (`Max-Age` in `auth_routes.rs`).
#[cfg_attr(target_os = "android", allow(dead_code))]
const MAX_AGE: Duration = Duration::days(30);

/// Must match `SESSION_COOKIE` in `crates/httpd/src/auth_middleware.rs`.
pub const SESSION_COOKIE: &str = "antre_session";

/// The session cookie's value among the web view's cookies for the daemon.
#[must_use]
pub fn find(cookies: &[Cookie<'_>]) -> Option<String> {
    cookies
        .iter()
        .find(|cookie| cookie.name() == SESSION_COOKIE && !cookie.value().is_empty())
        .map(|cookie| cookie.value().to_owned())
}

/// The cookie to put back for `server`, shaped like the one the daemon sets.
#[must_use]
#[cfg_attr(target_os = "android", allow(dead_code))]
pub fn restore(server: &Url, value: &str) -> Option<Cookie<'static>> {
    let host = server.host_str()?.to_owned();
    Some(
        Cookie::build((SESSION_COOKIE, value.to_owned()))
            .domain(host)
            .path("/")
            .http_only(true)
            .secure(server.scheme() == "https")
            .same_site(SameSite::Strict)
            .max_age(MAX_AGE)
            .build(),
    )
}

/// Keychain account for a daemon: its origin, so two daemons never share
/// a session.
#[must_use]
#[cfg_attr(target_os = "android", allow(dead_code))]
pub fn account(server: &Url) -> String {
    server.origin().ascii_serialization()
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_session_cookie_is_found_among_others() {
        let cookies = [
            Cookie::new("theme", "dark"),
            Cookie::new(SESSION_COOKIE, ""),
            Cookie::new(SESSION_COOKIE, "abc"),
        ];
        assert_eq!(find(&cookies).as_deref(), Some("abc"));
        assert_eq!(find(&cookies[..2]), None);
    }

    #[test]
    fn a_restored_cookie_is_scoped_to_the_daemon() {
        let server = Url::parse("https://box.example:8443/antre/").unwrap();
        let cookie = restore(&server, "abc").unwrap();
        assert_eq!(cookie.name(), SESSION_COOKIE);
        assert_eq!(cookie.domain(), Some("box.example"));
        assert_eq!(cookie.path(), Some("/"));
        assert_eq!(cookie.http_only(), Some(true));
        assert_eq!(cookie.secure(), Some(true));
        let local = restore(&Url::parse("http://localhost:13131/").unwrap(), "abc").unwrap();
        assert_eq!(local.secure(), Some(false));
    }

    #[test]
    fn each_daemon_has_its_own_keychain_entry() {
        let one = Url::parse("https://box.example/").unwrap();
        let two = Url::parse("https://box.example:8443/").unwrap();
        assert_ne!(account(&one), account(&two));
        assert_eq!(account(&one), "https://box.example");
    }
}
