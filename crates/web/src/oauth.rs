//! OAuth callback handler.

use std::collections::HashMap;

use {
    antre_common::outside_page::{OutsidePage, PageServer, SignInFailure},
    antre_httpd::AppState,
    axum::{
        extract::{Query, State},
        http::HeaderMap,
        response::IntoResponse,
    },
};

/// The code and state that the service sent back with the browser.
fn read_callback(params: &HashMap<String, String>) -> Result<(&str, &str), SignInFailure> {
    if params.contains_key("error") {
        return Err(SignInFailure::Refused);
    }
    match (params.get("code"), params.get("state")) {
        (Some(code), Some(state)) => Ok((code, state)),
        _ => Err(SignInFailure::Incomplete),
    }
}

pub async fn oauth_callback_handler(
    State(state): State<AppState>,
    Query(params): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let failed = |failure| OutsidePage::SignInFailed(failure, PageServer::Antre).respond(&headers);

    let (code, oauth_state) = match read_callback(&params) {
        Ok(answer) => answer,
        Err(failure) => {
            tracing::warn!(
                ?failure,
                error = params.get("error").map(tracing::field::debug),
                "OAuth callback without a code"
            );
            return failed(failure);
        },
    };

    let completion_params = serde_json::json!({
        "code": code,
        "state": oauth_state,
    });

    let completion = match state
        .gateway
        .services
        .provider_setup
        .oauth_complete(completion_params.clone())
        .await
    {
        Ok(result) => Ok(result),
        Err(provider_error) => match state
            .gateway
            .services
            .mcp
            .oauth_complete(completion_params.clone())
            .await
        {
            Ok(result) => Ok(result),
            Err(mcp_error) => state
                .gateway
                .services
                .channel
                .oauth_complete(completion_params)
                .await
                .map_err(|channel_error| (provider_error, mcp_error, channel_error)),
        },
    };

    match completion {
        Ok(_) => OutsidePage::SignedIn(PageServer::Antre).respond(&headers),
        Err((provider_error, mcp_error, channel_error)) => {
            tracing::warn!(
                provider_error = %provider_error,
                mcp_error = %mcp_error,
                channel_error = %channel_error,
                "OAuth callback completion failed"
            );
            failed(SignInFailure::NotFinished)
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
            .collect()
    }

    #[test]
    fn reads_the_code_and_the_state() {
        assert_eq!(
            read_callback(&params(&[("code", "c"), ("state", "s")])),
            Ok(("c", "s"))
        );
    }

    #[test]
    fn tells_a_refusal_from_an_incomplete_answer() {
        for refused in [
            params(&[("error", "access_denied"), ("state", "s")]),
            params(&[("error", "access_denied"), ("code", "c"), ("state", "s")]),
        ] {
            assert_eq!(read_callback(&refused), Err(SignInFailure::Refused));
        }
        for incomplete in [
            params(&[]),
            params(&[("code", "c")]),
            params(&[("state", "s")]),
        ] {
            assert_eq!(read_callback(&incomplete), Err(SignInFailure::Incomplete));
        }
    }
}
