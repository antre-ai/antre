//! HTTP routes: `/v1/daemons`, `/v1/push`, `/health`.
//!
//! Nothing is stored and nothing identifying is logged: no device token, no
//! endpoint, no ciphertext, no daemon token. Debug logs carry the transport
//! and the outcome only.

use {
    crate::{
        apns::ApnsClient,
        delivery::{DeliveryError, Push},
        fcm::FcmClient,
        rate_limit::RateLimiter,
        token::{RegistrationError, TokenAuthority},
        unifiedpush::UnifiedPushClient,
    },
    antre_push_protocol::{
        RegisterRequest, RegisterResponse, RelayErrorBody, RelayErrorCode, RelayPushRequest,
        RelayPushResponse, RelayTarget,
        relay::{PUSH_PATH, REGISTER_PATH, RelayPushStatus},
    },
    axum::{
        Json, Router,
        body::Bytes,
        extract::{ConnectInfo, DefaultBodyLimit, FromRequestParts, State},
        http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
        response::{IntoResponse, Response},
        routing::{get, post},
    },
    std::{
        convert::Infallible,
        net::{IpAddr, SocketAddr},
        sync::Arc,
        time::Duration,
    },
};

/// Requests are a few kilobytes at most (ciphertext is capped at 3.6 KB).
const MAX_BODY_BYTES: usize = 8 * 1024;

pub struct Limits {
    pub register_per_ip: RateLimiter,
    pub push_per_daemon: RateLimiter,
    pub push_per_ip: RateLimiter,
}

pub struct Relay {
    pub tokens: TokenAuthority,
    pub apns: Option<ApnsClient>,
    pub fcm: Option<FcmClient>,
    pub unified_push: Option<UnifiedPushClient>,
    pub limits: Limits,
    /// Behind a reverse proxy that appends the client address to
    /// `X-Forwarded-For` (Caddy does by default).
    pub trust_forwarded_for: bool,
}

pub fn router(relay: Arc<Relay>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route(REGISTER_PATH, post(register))
        .route(PUSH_PATH, post(push))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(relay)
}

/// Client address used for rate limiting. Never logged.
struct ClientIp(Option<IpAddr>);

impl FromRequestParts<Arc<Relay>> for ClientIp {
    type Rejection = Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        relay: &Arc<Relay>,
    ) -> Result<Self, Self::Rejection> {
        if relay.trust_forwarded_for
            && let Some(ip) = parts
                .headers
                .get("x-forwarded-for")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.rsplit(',').next())
                .and_then(|value| value.trim().parse().ok())
        {
            return Ok(Self(Some(ip)));
        }
        Ok(Self(
            parts
                .extensions
                .get::<ConnectInfo<SocketAddr>>()
                .map(|info| info.0.ip()),
        ))
    }
}

impl ClientIp {
    fn key(&self) -> String {
        self.0
            .map_or_else(|| "unknown".to_string(), |ip| ip.to_string())
    }
}

fn error(code: RelayErrorCode, message: &str, retry_after: Option<Duration>) -> Response {
    let status =
        StatusCode::from_u16(code.http_status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let retry_after_secs = retry_after.map(|wait| wait.as_secs().max(1));
    let mut response = (
        status,
        Json(RelayErrorBody {
            code,
            message: message.to_string(),
            retry_after_secs,
        }),
    )
        .into_response();
    if let Some(secs) = retry_after_secs
        && let Ok(value) = HeaderValue::from_str(&secs.to_string())
    {
        response.headers_mut().insert(header::RETRY_AFTER, value);
    }
    response
}

async fn health() -> StatusCode {
    StatusCode::OK
}

async fn register(State(relay): State<Arc<Relay>>, client: ClientIp, body: Bytes) -> Response {
    if let Err(wait) = relay.limits.register_per_ip.check(&client.key()) {
        return error(
            RelayErrorCode::RateLimited,
            "too many registrations",
            Some(wait),
        );
    }
    let request: RegisterRequest = if body.is_empty() {
        RegisterRequest::default()
    } else {
        match serde_json::from_slice(&body) {
            Ok(request) => request,
            Err(_) => {
                return error(
                    RelayErrorCode::InvalidRequest,
                    "invalid registration request",
                    None,
                );
            },
        }
    };
    match relay.tokens.register(request.registration_key.as_deref()) {
        Ok((daemon_id, token)) => {
            tracing::debug!("daemon registered");
            (
                StatusCode::CREATED,
                Json(RegisterResponse { daemon_id, token }),
            )
                .into_response()
        },
        Err(RegistrationError::KeyRequired) => error(
            RelayErrorCode::Forbidden,
            "this relay requires a registration key",
            None,
        ),
        Err(RegistrationError::UnknownKey) => {
            error(RelayErrorCode::Forbidden, "unknown registration key", None)
        },
    }
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
}

async fn push(
    State(relay): State<Arc<Relay>>,
    client: ClientIp,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Err(wait) = relay.limits.push_per_ip.check(&client.key()) {
        return error(RelayErrorCode::RateLimited, "too many requests", Some(wait));
    }
    let Some(daemon) = bearer(&headers).and_then(|token| relay.tokens.verify(token).ok()) else {
        return error(
            RelayErrorCode::Unauthorized,
            "missing or invalid daemon token",
            None,
        );
    };
    if let Err(wait) = relay.limits.push_per_daemon.check(&daemon.daemon_id) {
        return error(
            RelayErrorCode::RateLimited,
            "too many pushes for this daemon",
            Some(wait),
        );
    }
    let request: RelayPushRequest = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(_) => return error(RelayErrorCode::InvalidRequest, "invalid push request", None),
    };
    if let Err(validation) = request.validate() {
        return error(
            RelayErrorCode::InvalidRequest,
            &validation.to_string(),
            None,
        );
    }

    let push = Push {
        ciphertext: &request.ciphertext,
        ttl_secs: request.ttl_secs,
        urgency: request.urgency,
        collapse_id: request.collapse_id.as_deref(),
    };
    let kind = request.target.kind();
    let outcome = match &request.target {
        RelayTarget::Apns { token, environment } => match &relay.apns {
            Some(apns) => Some(apns.send(token, *environment, &push).await),
            None => None,
        },
        RelayTarget::Fcm { token } => match &relay.fcm {
            Some(fcm) => Some(fcm.send(token, &push).await),
            None => None,
        },
        RelayTarget::UnifiedPush { endpoint } => match &relay.unified_push {
            Some(unified_push) => Some(unified_push.send(endpoint, &push).await),
            None => None,
        },
    };
    match outcome {
        None => error(
            RelayErrorCode::TransportUnavailable,
            &format!("this relay does not deliver {kind}"),
            None,
        ),
        Some(Ok(())) => {
            tracing::debug!(transport = %kind, "push delivered");
            Json(RelayPushResponse {
                status: RelayPushStatus::Sent,
            })
            .into_response()
        },
        Some(Err(failure)) => {
            tracing::debug!(transport = %kind, outcome = ?failure.code(), "push not delivered");
            let message = match &failure {
                DeliveryError::Rejected(reason) => reason.clone(),
                other => other.to_string(),
            };
            error(
                failure.code(),
                &message,
                failure.retry_after_secs().map(Duration::from_secs),
            )
        },
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "server_tests.rs"]
mod tests;
