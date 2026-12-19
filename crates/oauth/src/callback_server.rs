use std::{collections::HashMap, sync::Arc};

use {
    antre_common::outside_page::{OutsidePage, PageServer, SignInFailure},
    axum::{Router, extract::Query, http::HeaderMap, routing::get},
    tokio::sync::oneshot,
};

use crate::{Error, Result};

/// The code sent back with the browser, else why there is none: for the caller, and for the page.
fn read_callback<'p>(
    params: &'p HashMap<String, String>,
    expected_state: &str,
) -> std::result::Result<&'p str, (&'static str, SignInFailure)> {
    let state = params
        .get("state")
        .ok_or(("missing state", SignInFailure::Incomplete))?;
    if state != expected_state {
        return Err(("state mismatch", SignInFailure::Expired));
    }
    if params.contains_key("error") {
        return Err(("access refused", SignInFailure::Refused));
    }
    params
        .get("code")
        .map(String::as_str)
        .ok_or(("missing code", SignInFailure::Incomplete))
}

/// Starts a local HTTP server to receive the OAuth callback, then shuts down.
pub struct CallbackServer;

impl CallbackServer {
    /// Listen on `{bind_addr}:{port}` for a GET `/auth/callback` with `code` and `state` params.
    /// Validates state matches `expected_state`, returns the authorization code.
    /// Times out after 60 seconds.
    pub async fn wait_for_code(
        port: u16,
        expected_state: String,
        bind_addr: &str,
    ) -> Result<String> {
        let ip: std::net::IpAddr = bind_addr
            .parse()
            .map_err(|e| Error::message(format!("invalid bind address '{bind_addr}': {e}")))?;
        let listener = tokio::net::TcpListener::bind(std::net::SocketAddr::new(ip, port)).await?;
        Self::wait_on(listener, expected_state).await
    }

    async fn wait_on(listener: tokio::net::TcpListener, expected_state: String) -> Result<String> {
        let (tx, rx) = oneshot::channel::<Result<String>>();
        let tx = Arc::new(std::sync::Mutex::new(Some(tx)));

        let app = Router::new().route(
            "/auth/callback",
            get(
                move |Query(params): Query<HashMap<String, String>>, headers: HeaderMap| {
                    let tx = tx.lock().unwrap_or_else(|e| e.into_inner()).take();
                    async move {
                        let (result, page) = match read_callback(&params, &expected_state) {
                            Ok(code) => (
                                Ok(code.to_owned()),
                                OutsidePage::SignedIn(PageServer::Callback),
                            ),
                            Err((reason, failure)) => (
                                Err(Error::message(reason)),
                                OutsidePage::SignInFailed(failure, PageServer::Callback),
                            ),
                        };
                        if let Some(tx) = tx {
                            let _ = tx.send(result);
                        }
                        page.respond(&headers)
                    }
                },
            ),
        );
        let server = axum::serve(listener, app);

        tokio::select! {
            result = rx => {
                result?
            }
            _ = server.into_future() => {
                Err(Error::message("server exited unexpectedly"))
            }
            _ = tokio::time::sleep(std::time::Duration::from_secs(60)) => {
                Err(Error::message("OAuth callback timed out after 60 seconds"))
            }
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    /// Sends the browser back with `query`: what the caller gets, and the page that is shown.
    async fn come_back(query: &str) -> (Result<String>, reqwest::Response) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let waiting = tokio::spawn(CallbackServer::wait_on(listener, "expected".to_owned()));
        let page = reqwest::Client::new()
            .get(format!("http://{address}/auth/callback?{query}"))
            .header("accept-language", "fr")
            .send()
            .await
            .unwrap();
        (waiting.await.unwrap(), page)
    }

    #[tokio::test]
    async fn gives_the_code_and_says_the_window_can_be_closed() {
        let (code, page) = come_back("code=abc&state=expected").await;
        assert_eq!(code.unwrap(), "abc");
        assert_eq!(page.status(), 200);
        assert!(page.headers().contains_key("content-security-policy"));
        let html = page.text().await.unwrap();
        assert!(html.contains("<html lang=\"fr\">"));
        assert!(html.contains("<h1>Connexion réussie</h1>"));
        assert!(
            !html.contains("class=\"action\""),
            "no link: the application is elsewhere"
        );
    }

    #[tokio::test]
    async fn a_failure_says_what_to_do_next() {
        for (query, error, sentence) in [
            ("code=abc&state=other", "state mismatch", "a déjà servi"),
            ("code=abc", "missing state", "est incomplète"),
            ("state=expected", "missing code", "est incomplète"),
            (
                "error=access_denied&state=expected",
                "access refused",
                "n’a pas donné l’accès",
            ),
        ] {
            let (code, page) = come_back(query).await;
            assert_eq!(code.unwrap_err().to_string(), error, "{query}");
            assert_eq!(page.status(), 400, "{query}");
            let html = page.text().await.unwrap();
            assert!(html.contains("<h1>La connexion a échoué</h1>"), "{query}");
            assert!(html.contains(sentence), "{query}");
            assert!(html.contains("recommencez la connexion"), "{query}");
        }
    }

    #[tokio::test]
    async fn what_the_service_sends_is_not_shown() {
        let (_, page) =
            come_back("state=%3Cscript%3Ealert(1)%3C/script%3E&error_description=call+me").await;
        let html = page.text().await.unwrap();
        assert!(!html.contains("alert(1)"));
        assert!(!html.contains("call me"));
    }
}
