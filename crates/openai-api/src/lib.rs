//! OpenAI-compatible HTTP API for the Antre gateway.
//!
//! `/v1/chat/completions`, `/v1/responses` and `/v1/models` let OpenAI SDKs,
//! IDEs and scripts call Antre. The `model` field picks the mode: a provider
//! model id (`provider::model`) is a passthrough call behind Antre's failover
//! chain; `agent:<id>` runs a turn of that Antre agent. See
//! `docs/src/openai-api.md`.

pub mod access;
pub mod agent;
mod chat_routes;
pub mod convert;
pub mod dispatch;
pub mod error;
mod models_routes;
pub mod passthrough;
pub mod rate_limit;
mod responses_routes;
pub mod responses_stream;
mod routes;
mod settings_routes;
pub mod state;
pub mod turn;
pub mod wire;

pub use {
    routes::{settings_router, v1_router},
    state::ApiState,
};
