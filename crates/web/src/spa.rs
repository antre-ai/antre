//! SPA fallback, onboarding redirect, and login page handlers.

use {
    antre_common::outside_page::OutsidePage,
    antre_httpd::AppState,
    axum::{
        extract::State,
        http::{HeaderMap, Uri, header::ACCEPT},
        response::{IntoResponse, Redirect},
    },
};

use crate::templates::{
    SpaTemplate, is_known_spa_route, onboarding_completed, render_spa_template,
    should_redirect_from_onboarding, should_redirect_to_onboarding,
};

pub async fn spa_fallback(
    State(state): State<AppState>,
    uri: Uri,
    headers: HeaderMap,
) -> impl IntoResponse {
    let spa_start = std::time::Instant::now();
    let path = uri.path();
    tracing::trace!(path, "spa_fallback: entered");
    if let Some(canonical) = canonical_standalone_path(path) {
        return Redirect::to(canonical).into_response();
    }

    if is_non_page_path(path) {
        if may_be_typed(path) && accepts_page(&headers) {
            return OutsidePage::NotFound.respond(&headers).into_response();
        }
        return (axum::http::StatusCode::NOT_FOUND, "not found").into_response();
    }

    let onboarded = onboarding_completed(&state.gateway).await;
    if should_redirect_to_onboarding(path, onboarded) {
        return Redirect::to("/onboarding").into_response();
    }

    if !is_known_spa_route(path) {
        return OutsidePage::NotFound.respond(&headers).into_response();
    }

    let response = render_spa_template(&state.gateway, SpaTemplate::Index, &headers).await;
    let elapsed = spa_start.elapsed().as_millis();
    if elapsed > 1000 {
        tracing::warn!(path, elapsed_ms = elapsed, "spa_fallback: SLOW response");
    }
    response
}

pub async fn onboarding_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let onboarded = onboarding_completed(&state.gateway).await;
    let auth_setup_pending = state
        .gateway
        .credential_store
        .as_ref()
        .is_some_and(|store| store.is_auth_disabled() || !store.is_setup_complete());

    if should_redirect_from_onboarding(onboarded, auth_setup_pending) {
        return Redirect::to("/").into_response();
    }

    render_spa_template(&state.gateway, SpaTemplate::Onboarding, &headers).await
}

pub async fn login_handler_page(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    render_spa_template(&state.gateway, SpaTemplate::Login, &headers).await
}

/// Offline fallback page: the service worker stores it and shows it when a page cannot be loaded.
pub async fn offline_handler(headers: HeaderMap) -> impl IntoResponse {
    OutsidePage::Offline.respond(&headers)
}

pub async fn setup_required_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    // If auth is already configured, redirect so stale bookmarks don't show
    // a misleading "Authentication Not Configured" page.
    if let Some(ref store) = state.gateway.credential_store
        && store.is_setup_complete()
    {
        return Redirect::to("/login").into_response();
    }
    OutsidePage::SetupRequired.respond(&headers).into_response()
}

fn canonical_standalone_path(path: &str) -> Option<&'static str> {
    match path {
        "/setup" | "/setup/" => Some("/onboarding"),
        "/onboarding/" => Some("/onboarding"),
        "/login/" => Some("/login"),
        "/setup-required/" => Some("/setup-required"),
        _ => None,
    }
}

/// False for the addresses only scripts ask for.
fn may_be_typed(path: &str) -> bool {
    !(path.starts_with("/assets/")
        || path.starts_with("/api/")
        || path == "/ws"
        || path.starts_with("/ws/"))
}

fn accepts_page(headers: &HeaderMap) -> bool {
    headers
        .get(ACCEPT)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|accept| accept.contains("text/html"))
}

fn is_non_page_path(path: &str) -> bool {
    !may_be_typed(path) || path.starts_with("/auth/") || path.contains('.')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonicalizes_standalone_paths() {
        assert_eq!(canonical_standalone_path("/setup"), Some("/onboarding"));
        assert_eq!(canonical_standalone_path("/setup/"), Some("/onboarding"));
        assert_eq!(
            canonical_standalone_path("/onboarding/"),
            Some("/onboarding")
        );
        assert_eq!(canonical_standalone_path("/login/"), Some("/login"));
        assert_eq!(
            canonical_standalone_path("/setup-required/"),
            Some("/setup-required")
        );
        assert_eq!(canonical_standalone_path("/chats/main/"), None);
    }

    #[test]
    fn filters_non_page_prefixes() {
        assert!(is_non_page_path("/api/unknown"));
        assert!(is_non_page_path("/assets/js/missing.js"));
        assert!(is_non_page_path("/ws"));
        assert!(is_non_page_path("/ws/chat"));
        assert!(is_non_page_path("/favicon.ico"));
        assert!(!is_non_page_path("/ws-hook"));
        assert!(!is_non_page_path("/does-not-exist"));
        assert!(!is_non_page_path("/settings/profile"));
    }

    #[test]
    fn a_browser_gets_a_page_for_a_mistyped_file_but_not_for_the_api() {
        assert!(may_be_typed("/index.htm"));
        assert!(may_be_typed("/auth/unknown"));
        assert!(!may_be_typed("/api/unknown"));
        assert!(!may_be_typed("/assets/missing.js"));
        assert!(!may_be_typed("/ws"));

        let mut headers = HeaderMap::new();
        assert!(!accepts_page(&headers));
        headers.insert(ACCEPT, axum::http::HeaderValue::from_static("image/*"));
        assert!(!accepts_page(&headers));
        headers.insert(
            ACCEPT,
            axum::http::HeaderValue::from_static("text/html,application/xhtml+xml,*/*;q=0.8"),
        );
        assert!(accepts_page(&headers));
    }
}
