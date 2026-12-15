//! `window.open` from the web UI: http(s) links go to the system browser, the
//! shell never opens a second webview.

use tauri::{
    Runtime, Url,
    webview::{NewWindowFeatures, NewWindowResponse},
};

fn opens_in_browser(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

pub fn on_new_window<R: Runtime>(url: Url, _features: NewWindowFeatures) -> NewWindowResponse<R> {
    if !opens_in_browser(&url) {
        tracing::warn!(scheme = url.scheme(), "refused to open a window");
        return NewWindowResponse::Deny;
    }
    if let Err(error) = open::that_detached(url.as_str()) {
        tracing::warn!(%error, host = url.host_str().unwrap_or_default(), "failed to open link in the browser");
    }
    NewWindowResponse::Deny
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_http_links_reach_the_browser() {
        for (url, expected) in [
            ("https://example.com/a", true),
            ("http://127.0.0.1:8080/", true),
            ("file:///etc/passwd", false),
            ("javascript:alert(1)", false),
            ("antre-render://1234/x", false),
        ] {
            let parsed = Url::parse(url).unwrap_or_else(|error| panic!("{url}: {error}"));
            assert_eq!(opens_in_browser(&parsed), expected, "{url}");
        }
    }
}
