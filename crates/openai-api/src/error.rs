//! Errors in the OpenAI wire format: `{"error": {"message", "type", "param", "code"}}`.

use std::time::Duration;

use {
    antre_agents::provider_error::{ProviderError, ProviderFailure},
    axum::{
        Json,
        http::{HeaderValue, StatusCode, header},
        response::{IntoResponse, Response},
    },
    serde::Serialize,
};

/// An error returned to an OpenAI-compatible client.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    pub status: StatusCode,
    pub kind: ErrorKind,
    pub message: String,
    pub param: Option<&'static str>,
    pub retry_after: Option<Duration>,
}

/// The `type` and `code` pair OpenAI clients branch on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorKind {
    InvalidRequest,
    InvalidApiKey,
    PermissionDenied,
    ModelNotFound,
    NotFound,
    RateLimited,
    InsufficientQuota,
    ContextLengthExceeded,
    Upstream,
    Timeout,
    Internal,
}

impl ErrorKind {
    fn type_str(self) -> &'static str {
        match self {
            Self::InvalidRequest | Self::ModelNotFound | Self::ContextLengthExceeded => {
                "invalid_request_error"
            },
            Self::InvalidApiKey => "authentication_error",
            Self::PermissionDenied => "permission_error",
            Self::NotFound => "not_found_error",
            Self::RateLimited | Self::InsufficientQuota => "rate_limit_error",
            Self::Upstream | Self::Timeout | Self::Internal => "api_error",
        }
    }

    fn code_str(self) -> Option<&'static str> {
        match self {
            Self::InvalidApiKey => Some("invalid_api_key"),
            Self::ModelNotFound => Some("model_not_found"),
            Self::RateLimited => Some("rate_limit_exceeded"),
            Self::InsufficientQuota => Some("insufficient_quota"),
            Self::ContextLengthExceeded => Some("context_length_exceeded"),
            Self::Timeout => Some("timeout"),
            Self::Upstream => Some("upstream_error"),
            Self::InvalidRequest | Self::PermissionDenied | Self::NotFound | Self::Internal => None,
        }
    }
}

impl ApiError {
    fn new(status: StatusCode, kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            status,
            kind,
            message: message.into(),
            param: None,
            retry_after: None,
        }
    }

    pub fn invalid_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, ErrorKind::InvalidRequest, message)
    }

    #[must_use]
    pub fn with_param(mut self, param: &'static str) -> Self {
        self.param = Some(param);
        self
    }

    pub fn invalid_api_key() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            ErrorKind::InvalidApiKey,
            "Missing or invalid API key. Create one in Antre, in Settings › OpenAI-compatible API.",
        )
    }

    pub fn permission_denied(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, ErrorKind::PermissionDenied, message)
    }

    pub fn model_not_found(model: &str) -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            ErrorKind::ModelNotFound,
            format!("The model '{model}' does not exist or this key cannot use it."),
        )
        .with_param("model")
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, ErrorKind::NotFound, message)
    }

    pub fn rate_limited(retry_after: Duration) -> Self {
        Self {
            retry_after: Some(retry_after),
            ..Self::new(
                StatusCode::TOO_MANY_REQUESTS,
                ErrorKind::RateLimited,
                "Rate limit reached for this API key.",
            )
        }
    }

    pub fn timeout(message: impl Into<String>) -> Self {
        Self::new(StatusCode::GATEWAY_TIMEOUT, ErrorKind::Timeout, message)
    }

    pub fn upstream(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_GATEWAY, ErrorKind::Upstream, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            ErrorKind::Internal,
            message,
        )
    }

    /// The JSON body, also used for the `error` event of a stream.
    #[must_use]
    pub fn body(&self) -> serde_json::Value {
        serde_json::to_value(ErrorEnvelope {
            error: ErrorBody {
                message: &self.message,
                kind: self.kind.type_str(),
                param: self.param,
                code: self.kind.code_str(),
            },
        })
        .unwrap_or_default()
    }
}

impl From<&ProviderFailure> for ApiError {
    fn from(failure: &ProviderFailure) -> Self {
        let message = format!("{} ({})", failure.message, failure.provider);
        match &failure.error {
            ProviderError::RateLimited { retry_after, .. } => Self {
                retry_after: *retry_after,
                ..Self::new(
                    StatusCode::TOO_MANY_REQUESTS,
                    ErrorKind::RateLimited,
                    message,
                )
            },
            ProviderError::QuotaExhausted { .. } | ProviderError::Billing => Self::new(
                StatusCode::TOO_MANY_REQUESTS,
                ErrorKind::InsufficientQuota,
                message,
            ),
            ProviderError::ContextWindowExceeded { .. } => Self::new(
                StatusCode::BAD_REQUEST,
                ErrorKind::ContextLengthExceeded,
                message,
            ),
            ProviderError::InvalidRequest => Self::invalid_request(message),
            ProviderError::Auth | ProviderError::Server { .. } | ProviderError::Network => {
                Self::upstream(message)
            },
            ProviderError::Other => Self::internal(message),
        }
    }
}

#[derive(Serialize)]
struct ErrorEnvelope<'a> {
    error: ErrorBody<'a>,
}

#[derive(Serialize)]
struct ErrorBody<'a> {
    message: &'a str,
    #[serde(rename = "type")]
    kind: &'static str,
    param: Option<&'static str>,
    code: Option<&'static str>,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut response = (self.status, Json(self.body())).into_response();
        if let Some(retry_after) = self.retry_after {
            let seconds = retry_after.as_secs().max(1).to_string();
            if let Ok(value) = HeaderValue::from_str(&seconds) {
                response.headers_mut().insert(header::RETRY_AFTER, value);
            }
        }
        response
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn body_matches_openai_shape() {
        let body = ApiError::model_not_found("nope").body();
        assert_eq!(body["error"]["type"], "invalid_request_error");
        assert_eq!(body["error"]["code"], "model_not_found");
        assert_eq!(body["error"]["param"], "model");
        assert!(
            body["error"]["message"]
                .as_str()
                .unwrap()
                .contains("'nope'")
        );
    }

    #[test]
    fn rate_limit_sets_retry_after() {
        let response = ApiError::rate_limited(Duration::from_millis(1500)).into_response();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()[header::RETRY_AFTER], "1");
    }

    #[test]
    fn provider_failures_map_to_client_errors() {
        let cases = [
            (
                ProviderError::RateLimited {
                    retry_after: Some(Duration::from_secs(9)),
                    scope: antre_agents::provider_error::LimitScope::Requests,
                },
                StatusCode::TOO_MANY_REQUESTS,
                ErrorKind::RateLimited,
            ),
            (
                ProviderError::Billing,
                StatusCode::TOO_MANY_REQUESTS,
                ErrorKind::InsufficientQuota,
            ),
            (
                ProviderError::ContextWindowExceeded { limit: None },
                StatusCode::BAD_REQUEST,
                ErrorKind::ContextLengthExceeded,
            ),
            (
                ProviderError::Auth,
                StatusCode::BAD_GATEWAY,
                ErrorKind::Upstream,
            ),
        ];
        for (error, status, kind) in cases {
            let failure = ProviderFailure::new(error, "openai", "boom");
            let api = ApiError::from(&failure);
            assert_eq!((api.status, api.kind), (status, kind));
        }
    }
}
