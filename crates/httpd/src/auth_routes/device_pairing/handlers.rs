//! `/api/auth/pairing/*`: sign a new device in with a short code, in either
//! direction, without typing a password on it. Both directions end in a
//! single-use session ticket (see `session_ticket.rs`) whose session is named
//! after the device.

use std::{net::SocketAddr, time::Instant};

use {
    axum::{
        Json,
        extract::{ConnectInfo, Path, State},
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Response},
    },
    serde::{Deserialize, Serialize},
};

use {
    super::{
        codes,
        store::{Decision, OfferStatus, PollOutcome, RedeemOutcome, RequestRefused},
    },
    crate::{
        auth_middleware::RequireAdmin,
        auth_routes::{AuthState, blocked_response, session_ticket::TICKET_TTL},
    },
    antre_gateway::auth::{DeviceKind, DeviceLabel},
};

/// Login-guard account for wrong codes and request floods.
const PAIRING_ACCOUNT: &str = "__pairing__";

fn error(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(serde_json::json!({ "code": code, "error": message })),
    )
        .into_response()
}

/// Pairing only makes sense once sign-in is required: before that, a session
/// cookie opens nothing that an anonymous visitor could not already reach.
fn unavailable(state: &AuthState) -> Option<Response> {
    let store = &state.credential_store;
    (!store.is_setup_complete() || store.is_auth_disabled()).then(|| {
        error(
            StatusCode::CONFLICT,
            "PAIRING_UNAVAILABLE",
            "set a password or a passkey before pairing devices",
        )
    })
}

/// The address a QR code points at: `base_url` (the origin the page was
/// loaded from, so reverse proxies and remote URLs just work) plus `path`.
/// `None` when no usable http(s) base was given.
pub(super) fn pairing_link(base_url: Option<&str>, path: &str) -> Option<String> {
    let base = url::Url::parse(base_url?.trim()).ok()?;
    let acceptable = matches!(base.scheme(), "http" | "https")
        && base.host_str().is_some()
        && base.username().is_empty()
        && base.password().is_none()
        && base.query().is_none()
        && base.fragment().is_none();
    acceptable.then(|| format!("{}{path}", base.as_str().trim_end_matches('/')))
}

fn qr_svg(link: &str) -> Option<String> {
    let code = qrcode::QrCode::new(link.as_bytes()).ok()?;
    Some(
        code.render::<qrcode::render::svg::Color>()
            .min_dimensions(200, 200)
            .quiet_zone(true)
            .build(),
    )
}

#[derive(Serialize)]
struct DeviceView {
    name: String,
    kind: DeviceKind,
}

impl From<DeviceLabel> for DeviceView {
    fn from(label: DeviceLabel) -> Self {
        Self {
            name: label.name,
            kind: label.kind,
        }
    }
}

#[derive(Serialize)]
struct CodeView {
    code: String,
    expires_in: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    link: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    qr_svg: Option<String>,
}

impl CodeView {
    fn new(code: &str, expires_in: std::time::Duration, link: Option<String>) -> Self {
        Self {
            code: codes::display(code),
            expires_in: expires_in.as_secs(),
            qr_svg: link.as_deref().and_then(qr_svg),
            link,
        }
    }
}

fn redeem_path(ticket: &str) -> String {
    format!("/api/auth/session-ticket/redeem?ticket={ticket}")
}

// ── A signed-in device shows a code ─────────────────────────────────────────

#[derive(Deserialize, Default)]
pub(super) struct CreateOfferBody {
    #[serde(default)]
    base_url: Option<String>,
}

pub(super) async fn create_offer(
    State(state): State<AuthState>,
    RequireAdmin(_identity): RequireAdmin,
    body: Option<Json<CreateOfferBody>>,
) -> Response {
    if let Some(response) = unavailable(&state) {
        return response;
    }
    let body = body.map(|Json(body)| body).unwrap_or_default();
    let offer = state.device_pairing.create_offer(Instant::now());
    let display = codes::display(&offer.code);
    let link = pairing_link(body.base_url.as_deref(), &format!("/login?pair={display}"));
    state
        .credential_store
        .audit_log("pairing_offer_created", None, None)
        .await;
    #[derive(Serialize)]
    struct Created {
        id: String,
        #[serde(flatten)]
        code: CodeView,
    }
    Json(Created {
        id: offer.id,
        code: CodeView::new(&offer.code, super::store::OFFER_TTL, link),
    })
    .into_response()
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
enum OfferStatusView {
    Pending { expires_in: u64 },
    Used { device: DeviceView },
    Gone,
}

pub(super) async fn offer_status(
    State(state): State<AuthState>,
    RequireAdmin(_identity): RequireAdmin,
    Path(id): Path<String>,
) -> Response {
    let view = match state.device_pairing.offer_status(&id, Instant::now()) {
        OfferStatus::Pending { expires_in } => OfferStatusView::Pending {
            expires_in: expires_in.as_secs(),
        },
        OfferStatus::Used { device } => OfferStatusView::Used {
            device: device.into(),
        },
        OfferStatus::Gone => OfferStatusView::Gone,
    };
    Json(view).into_response()
}

pub(super) async fn cancel_offer(
    State(state): State<AuthState>,
    RequireAdmin(_identity): RequireAdmin,
    Path(id): Path<String>,
) -> Response {
    if state.device_pairing.cancel_offer(&id) {
        StatusCode::NO_CONTENT.into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

#[derive(Deserialize)]
pub(super) struct DeviceBody {
    device_name: String,
    device_kind: DeviceKind,
}

impl DeviceBody {
    fn label(&self) -> Option<DeviceLabel> {
        DeviceLabel::new(&self.device_name, self.device_kind)
    }
}

#[derive(Deserialize)]
pub(super) struct RedeemBody {
    code: String,
    #[serde(flatten)]
    device: DeviceBody,
}

#[derive(Serialize)]
struct TicketView {
    redeem_path: String,
    expires_in: u64,
}

impl TicketView {
    fn new(ticket: &str) -> Self {
        Self {
            redeem_path: redeem_path(ticket),
            expires_in: TICKET_TTL.as_secs(),
        }
    }
}

/// The new device trades the code it was shown for a session ticket.
pub(super) async fn redeem_offer(
    State(state): State<AuthState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<RedeemBody>,
) -> Response {
    let client_ip = crate::request_throttle::resolve_client_ip(
        &headers,
        addr,
        state.gateway_state.behind_proxy,
    );
    if let Some(block) = state.login_guard.check(client_ip, PAIRING_ACCOUNT) {
        return blocked_response(block);
    }
    let Some(device) = body.device.label() else {
        return error(
            StatusCode::BAD_REQUEST,
            "DEVICE_NAME_REQUIRED",
            "give this device a name",
        );
    };
    let ip = client_ip.to_string();
    match state
        .device_pairing
        .redeem_offer(&body.code, &device, Instant::now())
    {
        RedeemOutcome::Redeemed => {
            state.login_guard.record_success(client_ip);
            state
                .credential_store
                .audit_log("pairing_code_redeemed", Some(&ip), Some(&device.name))
                .await;
            let ticket = state.session_tickets.issue_for_device(device);
            Json(TicketView::new(&ticket)).into_response()
        },
        outcome => {
            state.login_guard.record_failure(client_ip, PAIRING_ACCOUNT);
            state
                .credential_store
                .audit_log("pairing_code_rejected", Some(&ip), None)
                .await;
            if outcome == RedeemOutcome::LockedOut {
                tracing::warn!("too many wrong pairing codes: pending codes cancelled");
                state
                    .credential_store
                    .audit_log("pairing_codes_cancelled", Some(&ip), None)
                    .await;
            }
            error(
                StatusCode::UNAUTHORIZED,
                "PAIRING_CODE_INVALID",
                "this code is wrong, used or expired",
            )
        },
    }
}

// ── A new device shows a code ───────────────────────────────────────────────

#[derive(Deserialize)]
pub(super) struct CreateRequestBody {
    #[serde(flatten)]
    device: DeviceBody,
    #[serde(default)]
    base_url: Option<String>,
}

pub(super) async fn create_request(
    State(state): State<AuthState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<CreateRequestBody>,
) -> Response {
    let client_ip = crate::request_throttle::resolve_client_ip(
        &headers,
        addr,
        state.gateway_state.behind_proxy,
    );
    if let Some(block) = state.login_guard.check(client_ip, PAIRING_ACCOUNT) {
        return blocked_response(block);
    }
    if let Some(response) = unavailable(&state) {
        return response;
    }
    let Some(device) = body.device.label() else {
        return error(
            StatusCode::BAD_REQUEST,
            "DEVICE_NAME_REQUIRED",
            "give this device a name",
        );
    };
    let name = device.name.clone();
    let request = match state
        .device_pairing
        .create_request(device, client_ip, Instant::now())
    {
        Ok(request) => request,
        Err(RequestRefused::TooManyFromAddress | RequestRefused::TooManyPending) => {
            return error(
                StatusCode::TOO_MANY_REQUESTS,
                "PAIRING_BUSY",
                "too many devices are waiting for approval, try again in a few minutes",
            );
        },
    };
    state
        .credential_store
        .audit_log(
            "pairing_request_created",
            Some(&client_ip.to_string()),
            Some(&name),
        )
        .await;
    let display = codes::display(&request.code);
    let link = pairing_link(
        body.base_url.as_deref(),
        &format!("/settings/devices?approve={display}"),
    );
    #[derive(Serialize)]
    struct Created {
        poll_token: String,
        #[serde(flatten)]
        code: CodeView,
    }
    Json(Created {
        poll_token: request.poll_token,
        code: CodeView::new(&request.code, super::store::REQUEST_TTL, link),
    })
    .into_response()
}

#[derive(Deserialize)]
pub(super) struct PollBody {
    poll_token: String,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
enum PollView {
    Pending {
        expires_in: u64,
    },
    Approved {
        #[serde(flatten)]
        ticket: TicketView,
    },
    Denied,
    Gone,
}

pub(super) async fn poll_request(
    State(state): State<AuthState>,
    Json(body): Json<PollBody>,
) -> Response {
    let view = match state
        .device_pairing
        .poll_request(&body.poll_token, Instant::now())
    {
        PollOutcome::Pending { expires_in } => PollView::Pending {
            expires_in: expires_in.as_secs(),
        },
        PollOutcome::Approved(device) => PollView::Approved {
            ticket: TicketView::new(&state.session_tickets.issue_for_device(device)),
        },
        PollOutcome::Denied => PollView::Denied,
        PollOutcome::Gone => PollView::Gone,
    };
    Json(view).into_response()
}

#[derive(Deserialize)]
pub(super) struct CodeBody {
    code: String,
}

pub(super) async fn inspect_request(
    State(state): State<AuthState>,
    RequireAdmin(_identity): RequireAdmin,
    Json(body): Json<CodeBody>,
) -> Response {
    let Some(details) = state
        .device_pairing
        .inspect_request(&body.code, Instant::now())
    else {
        return no_such_request();
    };
    Json(serde_json::json!({
        "device": DeviceView::from(details.device),
        "address": details.address.to_string(),
        "age_seconds": details.age.as_secs(),
        "expires_in": details.expires_in.as_secs(),
    }))
    .into_response()
}

fn no_such_request() -> Response {
    error(
        StatusCode::NOT_FOUND,
        "PAIRING_REQUEST_NOT_FOUND",
        "no device is waiting with this code",
    )
}

async fn decide(state: AuthState, code: &str, decision: Decision) -> Response {
    let Some(device) = state.device_pairing.decide(code, decision, Instant::now()) else {
        return no_such_request();
    };
    let event = match decision {
        Decision::Approve => "pairing_request_approved",
        Decision::Deny => "pairing_request_denied",
    };
    state
        .credential_store
        .audit_log(event, None, Some(&device.name))
        .await;
    Json(serde_json::json!({ "device": DeviceView::from(device) })).into_response()
}

pub(super) async fn approve_request(
    State(state): State<AuthState>,
    RequireAdmin(_identity): RequireAdmin,
    Json(body): Json<CodeBody>,
) -> Response {
    decide(state, &body.code, Decision::Approve).await
}

pub(super) async fn deny_request(
    State(state): State<AuthState>,
    RequireAdmin(_identity): RequireAdmin,
    Json(body): Json<CodeBody>,
) -> Response {
    decide(state, &body.code, Decision::Deny).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_follow_the_page_origin() {
        assert_eq!(
            pairing_link(Some("https://antre.example.com"), "/login?pair=ABCD-EF01").as_deref(),
            Some("https://antre.example.com/login?pair=ABCD-EF01")
        );
        assert_eq!(
            pairing_link(Some("http://192.168.1.4:13131/"), "/x").as_deref(),
            Some("http://192.168.1.4:13131/x")
        );
    }

    #[test]
    fn unusable_bases_give_no_link() {
        for base in [
            "",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://user:pw@host",
            "https://host/?a=1",
            "https://host/#frag",
            "not a url",
        ] {
            assert_eq!(pairing_link(Some(base), "/x"), None, "{base}");
        }
        assert_eq!(pairing_link(None, "/x"), None);
    }

    #[test]
    fn a_link_renders_as_an_svg_qr_code() {
        let svg = qr_svg("https://antre.example.com/login?pair=ABCD-EF01").unwrap_or_default();
        assert!(svg.contains("<svg"));
    }
}
