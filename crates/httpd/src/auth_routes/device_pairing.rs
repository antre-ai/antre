//! Device pairing by short code or QR code, in both directions.

mod codes;
mod handlers;
mod store;

pub use store::DevicePairing;

use {
    super::AuthState,
    axum::routing::{get, post},
};

/// Routes nested under `/api/auth/pairing`.
pub(super) fn pairing_router() -> axum::Router<AuthState> {
    axum::Router::new()
        .route("/offers", post(handlers::create_offer))
        .route(
            "/offers/{id}",
            get(handlers::offer_status).delete(handlers::cancel_offer),
        )
        .route("/redeem", post(handlers::redeem_offer))
        .route("/requests", post(handlers::create_request))
        .route("/requests/poll", post(handlers::poll_request))
        .route("/requests/inspect", post(handlers::inspect_request))
        .route("/requests/approve", post(handlers::approve_request))
        .route("/requests/deny", post(handlers::deny_request))
}
