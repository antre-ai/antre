//! The device session from pairing: the daemon's session cookie.
//!
//! The web view keeps it in its own store; on iOS the app also copies it to
//! the Keychain and puts it back when the store has lost it (cleared web
//! data, a new web view container), so the phone stays paired.

use {
    cookie::{Cookie, SameSite, time::Duration},
    tauri::WebviewWindow,
    url::Url,
};

/// The daemon's session lifetime (`Max-Age` in `auth_routes.rs`).
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
const MAX_AGE: Duration = Duration::days(30);

/// Must match `SESSION_COOKIE` in `crates/httpd/src/auth_middleware.rs`.
pub const SESSION_COOKIE: &str = "antre_session";

/// The session cookie's value among the web view's cookies for the daemon.
#[must_use]
#[cfg_attr(desktop, allow(dead_code))]
pub fn find(cookies: &[Cookie<'_>]) -> Option<String> {
    cookies
        .iter()
        .find(|cookie| cookie.name() == SESSION_COOKIE && !cookie.value().is_empty())
        .map(|cookie| cookie.value().to_owned())
}

/// The cookie to put back for `server`, shaped like the one the daemon sets.
#[must_use]
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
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
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn account(server: &Url) -> String {
    server.origin().ascii_serialization()
}

/// The web view's cookies for `server`. Off the main thread: the cookie
/// store answers through it.
///
/// Not `cookies_for_url`: Tauri 2.13 unwraps its answer and aborts the app
/// when the web view does not answer. On Apple systems, see `apple_cookies`.
#[cfg_attr(desktop, allow(dead_code))]
pub fn of_server(window: &WebviewWindow, server: &Url) -> Option<Vec<Cookie<'static>>> {
    let host = server.host_str()?;
    #[cfg(target_vendor = "apple")]
    let cookies = crate::apple_cookies::all(window)?;
    #[cfg(not(target_vendor = "apple"))]
    let cookies = window.cookies().ok()?;
    Some(
        cookies
            .into_iter()
            .filter(|cookie| belongs_to(cookie, host))
            .collect(),
    )
}

/// Store `cookie` in the web view, off the main thread. Whether it worked.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn put(window: &WebviewWindow, cookie: &Cookie<'_>) -> bool {
    #[cfg(target_vendor = "apple")]
    return crate::apple_cookies::set(window, cookie);
    #[cfg(not(target_vendor = "apple"))]
    window.set_cookie(cookie.clone()).is_ok()
}

pub(crate) fn belongs_to(cookie: &Cookie<'_>, host: &str) -> bool {
    let Some(domain) = cookie.domain() else {
        return false;
    };
    let domain = domain.trim_start_matches('.');
    host.eq_ignore_ascii_case(domain)
        || host
            .len()
            .checked_sub(domain.len() + 1)
            .is_some_and(|start| {
                host.as_bytes()[start] == b'.' && host[start + 1..].eq_ignore_ascii_case(domain)
            })
}

/// Remove the session from the web view, off the main thread.
pub fn clear(window: &WebviewWindow, server: &Url) {
    #[cfg(target_vendor = "apple")]
    if let Some(host) = server.host_str()
        && !crate::apple_cookies::delete(window, host, SESSION_COOKIE)
    {
        tracing::warn!("could not remove the session");
    }
    #[cfg(not(target_vendor = "apple"))]
    clear_elsewhere(window, server);
}

#[cfg(not(target_vendor = "apple"))]
fn clear_elsewhere(window: &WebviewWindow, server: &Url) {
    let Some(cookies) = of_server(window, server) else {
        return;
    };
    for cookie in cookies {
        if cookie.name() == SESSION_COOKIE
            && let Err(error) = window.delete_cookie(cookie)
        {
            tracing::warn!(%error, "could not remove the session");
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cookie_belongs_to_its_host_and_the_hosts_under_its_domain() {
        let cookie = |domain: &str| Cookie::build(("a", "b")).domain(domain.to_owned()).build();
        assert!(belongs_to(&cookie("box.example"), "box.example"));
        assert!(belongs_to(&cookie(".example"), "box.example"));
        assert!(belongs_to(&cookie("127.0.0.1"), "127.0.0.1"));
        assert!(!belongs_to(&cookie("ox.example"), "box.example"));
        assert!(!belongs_to(&cookie("other.example"), "box.example"));
        assert!(!belongs_to(&Cookie::new("a", "b"), "box.example"));
    }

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
