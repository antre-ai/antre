//! Gateway: core business logic, protocol dispatch, session/node registry.
//!
//! Lifecycle:
//! 1. Load + validate config
//! 2. Resolve auth, bind address
//! 3. Build core gateway state (sessions, services, methods)
//! 4. Spawn background tasks (cron, update checks, MCP health)
//!
//! HTTP transport (routes, middleware, WebSocket upgrade) lives in `antre-httpd`.
//! All domain logic (agents, channels, etc.) lives in other crates and is
//! invoked through method handlers registered in `methods.rs`.

pub(crate) mod account_choice;
pub mod agent_persona;
pub mod approval;
pub mod auth;
pub mod auth_webauthn;
pub(crate) mod auto_approval;
mod autocompact;
pub(crate) mod automatic_account;
pub mod broadcast;
#[cfg(feature = "canvas")]
pub mod canvas;
pub mod channel;
pub mod channel_agent_tools;
pub mod channel_events;
pub mod channel_prompts;
pub mod channel_reactions;
pub mod channel_store;
pub mod channel_webhook_dedup;
pub mod channel_webhook_middleware;
pub mod channel_webhook_rate_limit;
pub mod chat;
pub mod chat_error;
pub(crate) mod compact_args;
pub mod config_reload;
#[cfg(feature = "connectors")]
pub mod connector_agent_tools;
#[cfg(feature = "connectors")]
pub mod connectors;
#[cfg(feature = "connectors")]
mod connectors_planner;
pub mod cron;
pub mod db_migrations;
pub mod delegation;
#[cfg(any(feature = "emulators", feature = "desktop-preview"))]
pub mod devices;
pub mod exec_allowlist;
pub mod exposure;
pub mod external_agents;
pub(crate) mod fast_mode;
pub mod files;
pub mod git_workflow;
pub mod goals;
pub mod hook_listing;
pub mod imported_agents;
pub(crate) mod learning;
#[cfg(feature = "local-llm")]
pub mod local_llm_setup;
pub mod log_file;
pub mod logs;
pub(crate) mod loops;
pub mod mcp_agent_tools;
pub mod mcp_health;
pub mod mcp_host;
pub mod mcp_service;
#[cfg(feature = "mdns")]
pub mod mdns;
pub(crate) mod memory_rerank;
pub mod message_log_store;
pub mod methods;
#[cfg(test)]
mod migration_versions_tests;
#[cfg(feature = "mods")]
pub mod mods;
#[cfg(feature = "mods")]
pub mod mods_registry;
#[cfg(feature = "netbird")]
pub mod netbird;
pub mod network_audit;
pub mod node_exec;
pub mod nodes;
pub mod onboarding;
pub mod pairing;
pub mod permission_modes;
pub mod plans;
pub mod project;
pub mod project_aware_tools;
pub mod provider_setup;
#[cfg(feature = "push-notifications")]
pub mod push;
pub mod server;
pub mod services;
pub mod session;
pub(crate) mod session_channel;
mod session_revocation;
pub mod session_rows;
pub mod session_types;
pub mod share_store;
pub(crate) mod shell_tasks;
pub mod side_panes;
#[cfg(feature = "trusted-network")]
pub(crate) mod site_approval;
pub mod state;
pub mod status_line;
#[cfg(feature = "tailscale")]
pub mod tailscale;
#[cfg(feature = "msteams")]
pub mod teams_agent_tools;
pub mod trace_link_store;
pub mod tts_phrases;
pub mod update_check;
pub mod updater;
pub mod usage;
#[cfg(feature = "vault")]
pub mod vault_lifecycle;
pub mod voice;
#[cfg(feature = "voice")]
pub mod voice_agent_tools;
#[cfg(feature = "voice")]
pub mod voice_persona;
pub mod web_questions;
pub mod webhooks;

#[cfg(test)]
pub(crate) fn config_override_test_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| std::sync::Mutex::new(()))
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

/// Run database migrations for the gateway crate.
///
/// This creates the auth tables (auth_password, passkeys, api_keys, auth_sessions),
/// env_variables, message_log, and channels tables. Should be called at application
/// startup after the other crate migrations (projects, sessions, cron).
pub async fn run_migrations(pool: &sqlx::SqlitePool) -> anyhow::Result<()> {
    sqlx::migrate!("./migrations")
        .set_ignore_missing(true)
        .run(pool)
        .await?;
    Ok(())
}
