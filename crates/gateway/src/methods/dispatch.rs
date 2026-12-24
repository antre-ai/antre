use std::{collections::HashMap, future::Future, pin::Pin, sync::Arc};

use tracing::{debug, warn};

use antre_protocol::{ErrorShape, ResponseFrame, error_codes};

use crate::state::GatewayState;

use super::services::mcp_features::{MCP_FEATURE_READ_METHODS, MCP_FEATURE_WRITE_METHODS};

// ── Types ────────────────────────────────────────────────────────────────────

/// Who is behind a method call, for the few methods only a person may use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Caller {
    /// A browser or app session (password, passkey, loopback, paired device).
    Interactive,
    /// A script authenticated with an API key, whatever its scopes.
    ApiKey,
}

impl From<crate::auth::AuthMethod> for Caller {
    fn from(method: crate::auth::AuthMethod) -> Self {
        match method {
            crate::auth::AuthMethod::ApiKey => Self::ApiKey,
            crate::auth::AuthMethod::Password
            | crate::auth::AuthMethod::Passkey
            | crate::auth::AuthMethod::Loopback => Self::Interactive,
        }
    }
}

/// Context passed to every method handler.
pub struct MethodContext {
    pub request_id: String,
    pub method: String,
    pub params: serde_json::Value,
    pub client_conn_id: String,
    pub client_role: String,
    pub client_scopes: Vec<String>,
    pub caller: Caller,
    pub state: Arc<GatewayState>,
    /// Optional channel context from the request frame (v4).
    pub channel: Option<String>,
}

/// The result a method handler produces.
pub type MethodResult = Result<serde_json::Value, ErrorShape>;

/// A boxed async method handler.
pub type HandlerFn =
    Box<dyn Fn(MethodContext) -> Pin<Box<dyn Future<Output = MethodResult> + Send>> + Send + Sync>;

// ── Scope authorization ──────────────────────────────────────────────────────

const NODE_METHODS: &[&str] = &["node.invoke.result", "node.event", "skills.bins"];

const READ_METHODS: &[&str] = &[
    "health",
    "workspace.list",
    "workspace.read",
    "changes.list",
    "changes.diff",
    "git.status",
    "git.diff",
    "git.pr",
    "logs.tail",
    "logs.list",
    "logs.status",
    "channels.status",
    "channels.list",
    "channels.senders.list",
    "status",
    "usage.status",
    "usage.cost",
    "delegation.list",
    "delegation.get",
    "shell_tasks.list",
    "shell_tasks.output",
    "plan.get",
    "goal.get",
    "loop.get",
    #[cfg(feature = "voice")]
    "tts.status",
    #[cfg(feature = "voice")]
    "tts.providers",
    #[cfg(feature = "voice")]
    "stt.status",
    #[cfg(feature = "voice")]
    "stt.providers",
    "models.list",
    "models.resolve",
    "models.list_all",
    "agents.list",
    #[cfg(feature = "agent")]
    "agents.get",
    #[cfg(feature = "agent")]
    "agents.identity.get",
    #[cfg(feature = "agent")]
    "agents.files.list",
    #[cfg(feature = "agent")]
    "agents.files.get",
    #[cfg(feature = "agent")]
    "agents.preset.get",
    #[cfg(feature = "agent")]
    "agents.presets_list",
    "modes.list",
    "commands.list",
    "commands.expand",
    "status_line.render",
    "checkpoints.turns",
    "agent.identity.get",
    "skills.list",
    "skills.status",
    "skills.security.status",
    "skills.repos.list",
    "skills.recipe",
    "skills.clawhub.search",
    "skills.clawhub.info",
    "skills.clawhub.scan",
    "skills.bundled.categories",
    "sessions.list",
    "sessions.rows",
    "sessions.preview",
    "sessions.search",
    "sessions.branches",
    "sessions.rewind_points",
    "sessions.versions",
    "sessions.organization",
    "sessions.proposals",
    "sessions.run_detail",
    "sessions.share.list",
    "projects.list",
    "projects.get",
    "projects.context",
    "projects.complete_path",
    "projects.files",
    "cron.list",
    "cron.status",
    "cron.runs",
    "webhooks.list",
    "webhooks.profiles",
    "webhooks.deliveries",
    "webhooks.delivery.get",
    "webhooks.delivery.payload",
    "webhooks.delivery.actions",
    "feedback.status",
    #[cfg(feature = "canvas")]
    "canvas.config",
    #[cfg(feature = "canvas")]
    "canvas.list",
    #[cfg(feature = "canvas")]
    "canvas.get",
    #[cfg(feature = "canvas")]
    "canvas.versions",
    #[cfg(feature = "canvas")]
    "canvas.preview_url",
    #[cfg(feature = "canvas")]
    "canvas.design_systems",
    #[cfg(feature = "canvas")]
    "canvas.stage",
    #[cfg(feature = "canvas")]
    "canvas.comments.list",
    #[cfg(feature = "canvas")]
    "canvas.artifacts",
    "learning.status",
    "learning.pending.list",
    "learning.pending.get",
    "learning.ledger.list",
    "learning.ledger.diff",
    "learning.config.get",
    "instrumentation.status",
    "heartbeat.status",
    "heartbeat.runs",
    "system-presence",
    "last-heartbeat",
    "node.list",
    "node.describe",
    "node.pairing.status",
    "chat.history",
    "chat.queued",
    "questions.list",
    "chat.context",
    "chat.raw_prompt",
    "chat.full_context",
    "providers.available",
    "providers.accounts.list",
    "providers.accounts.choices",
    "providers.accounts.backups",
    "providers.status",
    "providers.oauth.status",
    "providers.local.system_info",
    "providers.local.models",
    "providers.local.status",
    "providers.local.search_hf",
    "mcp.list",
    "mcp.status",
    "mcp.tools",
    "mcp.config.get",
    #[cfg(feature = "voice")]
    "tts.generate_phrase",
    #[cfg(feature = "voice")]
    "voice.config.get",
    #[cfg(feature = "voice")]
    "voice.config.voxtral_requirements",
    #[cfg(feature = "voice")]
    "voice.providers.all",
    #[cfg(feature = "voice")]
    "voice.elevenlabs.catalog",
    #[cfg(feature = "voice")]
    "voice.personas.list",
    #[cfg(feature = "voice")]
    "voice.personas.get",
    "memory.status",
    "memory.config.get",
    "memory.compaction.get",
    "memory.search",
    "memory.qmd.status",
    "hooks.list",
    #[cfg(feature = "mods")]
    "mods.list",
    #[cfg(feature = "mods")]
    "mods.get",
    #[cfg(feature = "mods")]
    "mods.ui",
    #[cfg(feature = "mods")]
    "mods.render",
    #[cfg(feature = "mods")]
    "mods.settings.get",
    #[cfg(feature = "mods")]
    "mods.registry.list",
    #[cfg(feature = "mods")]
    "mods.updates.check",
    "network.audit.list",
    "network.audit.tail",
    "network.audit.stats",
    "external_agents.list",
    "external_agents.status",
    "external_agents.sessions",
    "openclaw.detect",
    "openclaw.scan",
    "system.describe",
    "voicecall.status",
    #[cfg(feature = "connectors")]
    "connectors.available",
    #[cfg(feature = "connectors")]
    "connectors.accounts.list",
    #[cfg(feature = "connectors")]
    "connectors.channel_sources.list",
    #[cfg(feature = "connectors")]
    "connectors.datasets.list",
    #[cfg(feature = "connectors")]
    "connectors.runs.list",
    #[cfg(feature = "connectors")]
    "connectors.items.query",
    #[cfg(feature = "telephony")]
    "phone.providers.all",
];

const WRITE_METHODS: &[&str] = &[
    #[cfg(feature = "mods")]
    "mods.uiEvent",
    #[cfg(feature = "mods")]
    "mods.runCommand",
    "git.stage",
    "git.unstage",
    "git.hunk",
    "git.commit",
    "git.draft",
    "git.rebase",
    "git.pr.autofix",
    "delegation.cancel",
    "delegation.rerun",
    "shell_tasks.stop",
    "shell_tasks.background",
    "goal.set",
    "loop.command",
    "loop.stop",
    "goal.pause",
    "goal.resume",
    "goal.stop",
    "send",
    "chat.prompt_memory.refresh",
    "agent",
    "agent.wait",
    "agent.identity.update",
    "agent.identity.update_soul",
    #[cfg(feature = "agent")]
    "agents.create",
    #[cfg(feature = "agent")]
    "agents.update",
    #[cfg(feature = "agent")]
    "agents.delete",
    #[cfg(feature = "agent")]
    "agents.set_default",
    #[cfg(feature = "agent")]
    "agents.set_session",
    #[cfg(feature = "agent")]
    "agents.identity.update",
    #[cfg(feature = "agent")]
    "agents.identity.update_soul",
    #[cfg(feature = "agent")]
    "agents.files.set",
    #[cfg(feature = "agent")]
    "agents.preset.create",
    #[cfg(feature = "agent")]
    "agents.preset.update",
    #[cfg(feature = "agent")]
    "agents.preset.delete",
    #[cfg(feature = "agent")]
    "agents.preset.save",
    "modes.set_session",
    "checkpoints.restore",
    #[cfg(feature = "voice")]
    "tts.enable",
    #[cfg(feature = "voice")]
    "tts.disable",
    #[cfg(feature = "voice")]
    "tts.convert",
    #[cfg(feature = "voice")]
    "tts.setProvider",
    #[cfg(feature = "voice")]
    "stt.transcribe",
    #[cfg(feature = "voice")]
    "stt.setProvider",
    "nodes.set_session",
    "chat.send",
    "chat.send_sync",
    "chat.fast_mode",
    "chat.abort",
    "questions.answer",
    "chat.cancel_queued",
    "chat.cancel_quota_wait",
    "chat.retry_quota_wait",
    "chat.steer",
    "chat.inject_queued",
    "external_agents.bind",
    "external_agents.unbind",
    "chat.clear",
    "chat.compact",
    "chat.auto_compact",
    "browser.request",
    "logs.ack",
    "models.detect_supported",
    "models.cancel_detect",
    "models.test",
    "providers.save_key",
    "providers.save_model",
    "providers.save_models",
    "providers.validate_key",
    "providers.remove_key",
    "providers.import_external",
    "providers.add_custom",
    "providers.accounts.save",
    "providers.accounts.remove",
    "providers.accounts.clear_limits",
    "providers.accounts.reorder",
    "providers.accounts.automatic",
    "providers.accounts.delete_backups",
    "providers.oauth.start",
    "providers.oauth.complete",
    "providers.local.configure",
    "providers.local.configure_custom",
    "channels.add",
    "channels.remove",
    "channels.update",
    "channels.retry_ownership",
    "channels.senders.approve",
    "channels.senders.deny",
    "sessions.switch",
    "sessions.fork",
    "sessions.truncate",
    "sessions.switch_version",
    "sessions.groups.create",
    "sessions.groups.rename",
    "sessions.groups.reorder",
    "sessions.groups.delete",
    "sessions.move",
    "sessions.pin",
    "sessions.start_proposal",
    "sessions.voice.generate",
    "sessions.clear_all",
    "sessions.share.create",
    "sessions.share.revoke",
    "projects.upsert",
    "projects.delete",
    "projects.detect",
    // Runs a scanner through uvx on the host, for up to five minutes.
    "skills.security.scan",
    "skills.install",
    "skills.clawhub.install",
    "skills.remove",
    "skills.repos.remove",
    "skills.repos.export",
    "skills.repos.import",
    "skills.repos.unquarantine",
    "skills.emergency_disable",
    "skills.skill.trust",
    "skills.skill.enable",
    "skills.skill.disable",
    "skills.install_dep",
    "skills.skill.save",
    "skills.bundled.toggle_category",
    "mcp.add",
    "mcp.remove",
    "mcp.enable",
    "mcp.disable",
    "mcp.restart",
    "mcp.reauth",
    "mcp.update",
    "mcp.config.update",
    "mcp.oauth.start",
    "mcp.oauth.complete",
    "cron.add",
    "cron.update",
    "cron.remove",
    "cron.run",
    "webhooks.get",
    "webhooks.create",
    "webhooks.update",
    "webhooks.delete",
    "webhooks.test",
    // Writes a score against a trace: a mutation, not a read.
    "feedback.submit",
    #[cfg(feature = "canvas")]
    "canvas.create",
    #[cfg(feature = "canvas")]
    "canvas.revert",
    #[cfg(feature = "canvas")]
    "canvas.rename",
    #[cfg(feature = "canvas")]
    "canvas.publish",
    #[cfg(feature = "canvas")]
    "canvas.unpublish",
    #[cfg(feature = "canvas")]
    "canvas.comments.add",
    #[cfg(feature = "canvas")]
    "canvas.comments.resolve",
    #[cfg(feature = "canvas")]
    "canvas.comments.delete",
    // Learned changes write skills and memory, or start a model call.
    "learning.pending.approve",
    "learning.pending.reject",
    "learning.pending.update",
    "learning.config.update",
    "learning.ledger.rollback",
    "learning.skill.set",
    "learning.review.run",
    "learning.curator.run",
    "instrumentation.test",
    "heartbeat.update",
    "heartbeat.run",
    #[cfg(feature = "voice")]
    "voice.config.save_key",
    #[cfg(feature = "voice")]
    "voice.config.save_settings",
    #[cfg(feature = "voice")]
    "voice.config.remove_key",
    #[cfg(feature = "voice")]
    "voice.provider.toggle",
    #[cfg(feature = "voice")]
    "voice.override.session.set",
    #[cfg(feature = "voice")]
    "voice.override.session.clear",
    #[cfg(feature = "voice")]
    "voice.override.channel.set",
    #[cfg(feature = "voice")]
    "voice.override.channel.clear",
    #[cfg(feature = "voice")]
    "voice.personas.create",
    #[cfg(feature = "voice")]
    "voice.personas.update",
    #[cfg(feature = "voice")]
    "voice.personas.delete",
    #[cfg(feature = "voice")]
    "voice.personas.set_active",
    "memory.config.update",
    "memory.compaction.update",
    "hooks.enable",
    "hooks.disable",
    "hooks.save",
    "hooks.reload",
    "location.result",
    "openclaw.import",
    "voicecall.initiate",
    "voicecall.end",
    #[cfg(feature = "telephony")]
    "phone.provider.toggle",
    #[cfg(feature = "telephony")]
    "phone.config.save_key",
    #[cfg(feature = "telephony")]
    "phone.config.save_settings",
    #[cfg(feature = "telephony")]
    "phone.config.remove_key",
    "subscribe",
    "unsubscribe",
    "channel.join",
    "channel.leave",
    #[cfg(feature = "connectors")]
    "connectors.accounts.remove",
    #[cfg(feature = "connectors")]
    "connectors.datasets.remove",
];

const APPROVAL_METHODS: &[&str] = &[
    "exec.approval.request",
    "exec.approval.resolve",
    "mcp.elicitation.list",
    "mcp.elicitation.resolve",
];

const PAIRING_METHODS: &[&str] = &[
    "node.pair.request",
    "node.pair.list",
    "node.pair.approve",
    "node.pair.reject",
    "node.pair.verify",
    "node.pairing.enable",
    "node.pairing.disable",
    "node.pairing.status",
    "device.pair.list",
    "device.pair.approve",
    "device.pair.reject",
    "device.token.create",
    "device.token.rotate",
    "device.token.revoke",
    "node.rename",
];

/// Methods whose errors may quote the form of an MCP server (its fields,
/// limits and allowed values) or the rejected answer. `operator.read` keys see
/// the logs, so these messages only go back to the caller.
const FORM_ANSWER_METHODS: &[&str] = &["questions.answer", "mcp.elicitation.resolve"];

fn is_in(method: &str, list: &[&str]) -> bool {
    list.contains(&method)
}

/// Check role + scopes for a method. Returns None if authorized, Some(error) if not.
pub fn authorize_method(method: &str, role: &str, scopes: &[String]) -> Option<ErrorShape> {
    use antre_protocol::scopes as s;

    if is_in(method, NODE_METHODS) {
        if role == "node" {
            return None;
        }
        return Some(ErrorShape::new(
            error_codes::FORBIDDEN,
            format!("unauthorized role: {role}"),
        ));
    }
    if role == "node" || role != "operator" {
        return Some(ErrorShape::new(
            error_codes::FORBIDDEN,
            format!("unauthorized role: {role}"),
        ));
    }

    let has = |scope: &str| scopes.iter().any(|s| s == scope);
    if has(s::ADMIN) {
        return None;
    }

    if is_in(method, APPROVAL_METHODS) && !has(s::APPROVALS) {
        return Some(ErrorShape::new(
            error_codes::UNAUTHORIZED,
            "missing scope: operator.approvals",
        ));
    }
    if is_in(method, PAIRING_METHODS) && !has(s::PAIRING) {
        return Some(ErrorShape::new(
            error_codes::UNAUTHORIZED,
            "missing scope: operator.pairing",
        ));
    }
    let read_method = is_in(method, READ_METHODS) || is_in(method, MCP_FEATURE_READ_METHODS);
    let write_method = is_in(method, WRITE_METHODS) || is_in(method, MCP_FEATURE_WRITE_METHODS);
    if read_method && !(has(s::READ) || has(s::WRITE)) {
        return Some(ErrorShape::new(
            error_codes::UNAUTHORIZED,
            "missing scope: operator.read",
        ));
    }
    if write_method && !has(s::WRITE) {
        return Some(ErrorShape::new(
            error_codes::UNAUTHORIZED,
            "missing scope: operator.write",
        ));
    }

    if is_in(method, APPROVAL_METHODS)
        || is_in(method, PAIRING_METHODS)
        || read_method
        || write_method
    {
        return None;
    }

    Some(ErrorShape::new(
        error_codes::UNAUTHORIZED,
        "missing scope: operator.admin",
    ))
}

// ── Method registry ──────────────────────────────────────────────────────────

pub struct MethodRegistry {
    handlers: HashMap<String, HandlerFn>,
}

impl Default for MethodRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl MethodRegistry {
    pub fn new() -> Self {
        let mut reg = Self {
            handlers: HashMap::new(),
        };
        reg.register_defaults();
        reg
    }

    /// Whether `method` only reads, so its work can be dropped once the
    /// caller is gone.
    #[must_use]
    pub fn is_read_only(&self, method: &str) -> bool {
        (is_in(method, READ_METHODS) || is_in(method, MCP_FEATURE_READ_METHODS))
            && !is_in(method, WRITE_METHODS)
    }

    pub fn register(&mut self, method: impl Into<String>, handler: HandlerFn) {
        self.handlers.insert(method.into(), handler);
    }

    pub async fn dispatch(&self, ctx: MethodContext) -> ResponseFrame {
        let method = ctx.method.clone();
        let request_id = ctx.request_id.clone();
        let conn_id = ctx.client_conn_id.clone();

        if let Some(err) = authorize_method(&method, &ctx.client_role, &ctx.client_scopes) {
            warn!(method, conn_id = %conn_id, code = %err.code, "method auth denied");
            return ResponseFrame::err(&request_id, err);
        }

        let Some(handler) = self.handlers.get(&method) else {
            warn!(method, conn_id = %conn_id, "unknown method");
            return ResponseFrame::err(
                &request_id,
                ErrorShape::new(
                    error_codes::UNKNOWN_METHOD,
                    format!("unknown method: {method}"),
                ),
            );
        };

        debug!(method, request_id = %request_id, conn_id = %conn_id, "dispatching method");
        match handler(ctx).await {
            Ok(payload) => {
                debug!(method, request_id = %request_id, "method ok");
                ResponseFrame::ok(&request_id, payload)
            },
            Err(err) => {
                if is_in(&method, FORM_ANSWER_METHODS) {
                    warn!(method, request_id = %request_id, code = %err.code, "answer failed, reason withheld from the logs");
                } else if err.code == error_codes::UNAVAILABLE {
                    debug!(method, request_id = %request_id, code = %err.code, msg = %err.message, "method unavailable");
                } else {
                    warn!(method, request_id = %request_id, code = %err.code, msg = %err.message, "method error");
                }
                ResponseFrame::err(&request_id, err)
            },
        }
    }

    pub fn method_names(&self) -> Vec<String> {
        let mut names: Vec<_> = self.handlers.keys().cloned().collect();
        names.sort();
        names
    }

    fn register_defaults(&mut self) {
        super::gateway::register(self);
        super::node::register(self);
        super::pairing::register(self);
        super::services::register(self);
        super::subscribe::register(self);
        super::channel_mux::register(self);
    }
}

/// Load the disabled hooks set from `data_dir/disabled_hooks.json`.
pub(crate) fn load_disabled_hooks() -> std::collections::HashSet<String> {
    let path = antre_config::data_dir().join("disabled_hooks.json");
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Write the disabled hooks set to `data_dir/disabled_hooks.json`.
pub(crate) fn save_disabled_hooks(
    disabled: &std::collections::HashSet<String>,
) -> std::io::Result<()> {
    let path = antre_config::data_dir().join("disabled_hooks.json");
    let json = serde_json::to_string_pretty(disabled).map_err(std::io::Error::other)?;
    std::fs::write(path, json)
}

#[cfg(test)]
mod scope_coverage;

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn scopes(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn only_methods_without_writes_are_read_only() {
        let registry = MethodRegistry {
            handlers: HashMap::new(),
        };
        assert!(registry.is_read_only("chat.context"));
        assert!(registry.is_read_only("usage.cost"));
        assert!(!registry.is_read_only("chat.send"));
        assert!(!registry.is_read_only("sessions.switch"));
        assert!(!registry.is_read_only("unknown.method"));
        for method in READ_METHODS {
            assert_eq!(
                registry.is_read_only(method),
                !WRITE_METHODS.contains(method)
            );
        }
    }

    fn assert_error_code(result: Option<ErrorShape>, expected_code: &str) {
        let err = result.expect("expected an error");
        assert_eq!(err.code, expected_code, "wrong error code: {}", err.message);
    }

    #[test]
    fn senders_list_requires_read() {
        assert!(
            authorize_method(
                "channels.senders.list",
                "operator",
                &scopes(&["operator.read"])
            )
            .is_none()
        );
        assert_error_code(
            authorize_method("channels.senders.list", "operator", &scopes(&[])),
            "UNAUTHORIZED",
        );
    }

    #[cfg(feature = "canvas")]
    #[test]
    fn canvas_reads_and_writes_are_scoped() {
        for method in [
            "canvas.config",
            "canvas.list",
            "canvas.get",
            "canvas.preview_url",
            "canvas.stage",
            "canvas.comments.list",
            "canvas.artifacts",
        ] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.read"])).is_none(),
                "{method}"
            );
        }
        for method in [
            "canvas.create",
            "canvas.revert",
            "canvas.rename",
            "canvas.publish",
            "canvas.unpublish",
            "canvas.comments.add",
            "canvas.comments.resolve",
            "canvas.comments.delete",
        ] {
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.read"])),
                "UNAUTHORIZED",
            );
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.write"])).is_none(),
                "{method}"
            );
        }
    }

    #[test]
    fn provider_accounts_are_changed_with_the_write_scope() {
        for method in [
            "providers.accounts.list",
            "providers.accounts.choices",
            "providers.accounts.backups",
        ] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.read"])).is_none(),
                "{method}"
            );
        }
        for method in [
            "providers.save_key",
            "providers.accounts.save",
            "providers.accounts.automatic",
            "providers.accounts.delete_backups",
            "providers.accounts.clear_limits",
        ] {
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.read"])),
                "UNAUTHORIZED",
            );
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.write"])).is_none(),
                "{method}"
            );
        }
    }

    #[test]
    fn git_outward_actions_need_admin() {
        for method in ["git.status", "git.diff", "git.pr"] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.read"])).is_none(),
                "{method}"
            );
        }
        for method in [
            "git.stage",
            "git.unstage",
            "git.hunk",
            "git.commit",
            "git.draft",
            "git.rebase",
            "git.pr.autofix",
        ] {
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.read"])),
                "UNAUTHORIZED",
            );
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.write"])).is_none(),
                "{method}"
            );
        }
        for method in [
            "git.push",
            "git.pr.create",
            "git.discard",
            "git.worktree.remove",
        ] {
            assert_error_code(
                authorize_method(
                    method,
                    "operator",
                    &scopes(&["operator.read", "operator.write"]),
                ),
                "UNAUTHORIZED",
            );
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.admin"])).is_none(),
                "{method}"
            );
        }
    }

    #[test]
    fn learning_reads_need_read_and_changes_need_write() {
        for method in [
            "learning.status",
            "learning.pending.list",
            "learning.ledger.diff",
            "learning.config.get",
        ] {
            assert!(authorize_method(method, "operator", &scopes(&["operator.read"])).is_none());
        }
        for method in [
            "learning.pending.approve",
            "learning.pending.update",
            "learning.config.update",
            "learning.ledger.rollback",
            "learning.skill.set",
            "learning.review.run",
            "learning.curator.run",
        ] {
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.read"])),
                "UNAUTHORIZED",
            );
            assert!(authorize_method(method, "operator", &scopes(&["operator.write"])).is_none());
        }
    }

    #[test]
    fn feedback_status_requires_read_but_submit_requires_write() {
        // Submitting writes a score against a trace. A read-scoped client must
        // not be able to record or retract one.
        assert!(
            authorize_method("feedback.status", "operator", &scopes(&["operator.read"])).is_none()
        );
        assert_error_code(
            authorize_method("feedback.submit", "operator", &scopes(&["operator.read"])),
            "UNAUTHORIZED",
        );
        assert!(
            authorize_method("feedback.submit", "operator", &scopes(&["operator.write"])).is_none()
        );
    }

    #[test]
    fn node_invoke_requires_admin_scope() {
        assert_error_code(
            authorize_method("node.invoke", "operator", &scopes(&["operator.write"])),
            "UNAUTHORIZED",
        );
        assert!(
            authorize_method("node.invoke", "operator", &scopes(&["operator.admin"])).is_none()
        );
    }

    #[test]
    fn custom_acp_agents_need_admin_and_session_lists_need_read() {
        for method in [
            "external_agents.custom.save",
            "external_agents.custom.remove",
        ] {
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.write"])),
                "UNAUTHORIZED",
            );
            assert!(authorize_method(method, "operator", &scopes(&["operator.admin"])).is_none());
        }
        assert!(
            authorize_method(
                "external_agents.sessions",
                "operator",
                &scopes(&["operator.read"])
            )
            .is_none()
        );
    }

    #[cfg(feature = "connectors")]
    #[test]
    fn connector_methods_use_read_and_write_scopes() {
        for method in [
            "connectors.available",
            "connectors.accounts.list",
            "connectors.channel_sources.list",
            "connectors.datasets.list",
            "connectors.runs.list",
            "connectors.items.query",
        ] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.read"])).is_none(),
                "read scope should authorize {method}"
            );
            assert_error_code(
                authorize_method(method, "operator", &scopes(&[])),
                "UNAUTHORIZED",
            );
        }
        for method in ["connectors.accounts.remove", "connectors.datasets.remove"] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.write"])).is_none(),
                "write scope should authorize {method}"
            );
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.read"])),
                "UNAUTHORIZED",
            );
        }
        for method in [
            "connectors.accounts.add",
            "connectors.accounts.update",
            "connectors.accounts.test",
            "connectors.datasets.compile",
            "connectors.datasets.add",
            "connectors.datasets.update",
            "connectors.datasets.sync",
        ] {
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.write"])),
                "UNAUTHORIZED",
            );
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.admin"])).is_none(),
                "admin scope should authorize network-capable method {method}"
            );
        }
    }

    #[test]
    fn senders_approve_requires_write() {
        assert!(
            authorize_method(
                "channels.senders.approve",
                "operator",
                &scopes(&["operator.write"])
            )
            .is_none()
        );
        assert_error_code(
            authorize_method(
                "channels.senders.approve",
                "operator",
                &scopes(&["operator.read"]),
            ),
            "UNAUTHORIZED",
        );
    }

    #[test]
    fn senders_deny_requires_write() {
        assert!(
            authorize_method(
                "channels.senders.deny",
                "operator",
                &scopes(&["operator.write"])
            )
            .is_none()
        );
        assert_error_code(
            authorize_method(
                "channels.senders.deny",
                "operator",
                &scopes(&["operator.read"]),
            ),
            "UNAUTHORIZED",
        );
    }

    #[test]
    fn admin_scope_allows_all_sender_methods() {
        for method in &[
            "channels.senders.list",
            "channels.senders.approve",
            "channels.senders.deny",
        ] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.admin"])).is_none(),
                "admin should authorize {method}"
            );
        }
    }

    #[test]
    fn node_role_denied_sender_methods() {
        for method in &[
            "channels.senders.list",
            "channels.senders.approve",
            "channels.senders.deny",
        ] {
            assert_error_code(
                authorize_method(method, "node", &scopes(&["operator.admin"])),
                "FORBIDDEN",
            );
        }
    }

    #[test]
    fn identity_get_requires_read() {
        assert!(
            authorize_method(
                "agent.identity.get",
                "operator",
                &scopes(&["operator.read"])
            )
            .is_none()
        );
        assert_error_code(
            authorize_method("agent.identity.get", "operator", &scopes(&[])),
            "UNAUTHORIZED",
        );
    }

    #[test]
    fn identity_update_requires_write() {
        assert!(
            authorize_method(
                "agent.identity.update",
                "operator",
                &scopes(&["operator.write"])
            )
            .is_none()
        );
        assert_error_code(
            authorize_method(
                "agent.identity.update",
                "operator",
                &scopes(&["operator.read"]),
            ),
            "UNAUTHORIZED",
        );
    }

    #[test]
    fn identity_update_soul_requires_write() {
        assert!(
            authorize_method(
                "agent.identity.update_soul",
                "operator",
                &scopes(&["operator.write"])
            )
            .is_none()
        );
        assert_error_code(
            authorize_method(
                "agent.identity.update_soul",
                "operator",
                &scopes(&["operator.read"]),
            ),
            "UNAUTHORIZED",
        );
    }

    #[test]
    fn cron_read_methods_require_read() {
        for method in &["cron.list", "cron.status", "cron.runs"] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.read"])).is_none(),
                "read scope should authorize {method}"
            );
            assert_error_code(
                authorize_method(method, "operator", &scopes(&[])),
                "UNAUTHORIZED",
            );
        }
    }

    #[test]
    fn cron_write_methods_require_write() {
        for method in &["cron.add", "cron.update", "cron.remove", "cron.run"] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.write"])).is_none(),
                "write scope should authorize {method}"
            );
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.read"])),
                "UNAUTHORIZED",
            );
        }
    }

    #[test]
    fn hooks_list_requires_read() {
        assert!(authorize_method("hooks.list", "operator", &scopes(&["operator.read"])).is_none());
        assert_error_code(
            authorize_method("hooks.list", "operator", &scopes(&[])),
            "UNAUTHORIZED",
        );
    }

    #[test]
    fn hooks_write_methods_require_write() {
        for method in &[
            "hooks.enable",
            "hooks.disable",
            "hooks.save",
            "hooks.reload",
        ] {
            assert!(
                authorize_method(method, "operator", &scopes(&["operator.write"])).is_none(),
                "write scope should authorize {method}"
            );
            assert_error_code(
                authorize_method(method, "operator", &scopes(&["operator.read"])),
                "UNAUTHORIZED",
            );
        }
    }

    #[test]
    fn unknown_method_returns_unknown_code() {
        use crate::{
            auth::{AuthMode, ResolvedAuth},
            services::GatewayServices,
            state::GatewayState,
        };

        let reg = MethodRegistry::new();
        let ctx = MethodContext {
            request_id: "test".into(),
            method: "nonexistent.method".into(),
            params: serde_json::Value::Null,
            client_conn_id: "conn-1".into(),
            client_role: "operator".into(),
            client_scopes: scopes(&["operator.admin"]),
            caller: Caller::Interactive,
            state: GatewayState::new(
                ResolvedAuth {
                    mode: AuthMode::Token,
                    token: None,
                    password: None,
                },
                GatewayServices::noop(),
            ),
            channel: None,
        };
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("runtime");
        let resp = rt.block_on(reg.dispatch(ctx));
        assert!(!resp.ok);
        assert_eq!(
            resp.error.as_ref().map(|e| e.code.as_str()),
            Some("UNKNOWN_METHOD")
        );
    }

    /// Guards the fix end to end rather than only at `authorize_method`: the
    /// method was reachable with `operator.read` while writing a score, so a
    /// read-scoped client could forge or retract feedback.
    #[test]
    fn feedback_submit_is_rejected_for_read_scoped_clients() {
        use crate::{
            auth::{AuthMode, ResolvedAuth},
            services::GatewayServices,
            state::GatewayState,
        };

        let reg = MethodRegistry::new();
        let ctx = MethodContext {
            request_id: "test".into(),
            method: "feedback.submit".into(),
            params: serde_json::json!({
                "sessionKey": "someone-elses-session",
                "messageId": "run-1",
                "signal": "positive",
                // Ignored by the handler, which attributes to the
                // authenticated operator; present here to prove the request
                // cannot choose whose vote it writes.
                "userId": "victim",
            }),
            client_conn_id: "conn-1".into(),
            client_role: "operator".into(),
            client_scopes: scopes(&["operator.read"]),
            caller: Caller::Interactive,
            state: GatewayState::new(
                ResolvedAuth {
                    mode: AuthMode::Token,
                    token: None,
                    password: None,
                },
                GatewayServices::noop(),
            ),
            channel: None,
        };
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("runtime");
        let resp = rt.block_on(reg.dispatch(ctx));
        assert!(!resp.ok);
        assert_eq!(
            resp.error.as_ref().map(|e| e.code.as_str()),
            Some("UNAUTHORIZED")
        );
    }

    #[test]
    fn a_read_key_sees_the_skills_scan_but_cannot_start_it() {
        let read = scopes(&["operator.read"]);
        assert!(authorize_method("skills.security.status", "operator", &read).is_none());
        assert_error_code(
            authorize_method("skills.security.scan", "operator", &read),
            "UNAUTHORIZED",
        );
        let write = scopes(&["operator.write"]);
        assert!(authorize_method("skills.security.scan", "operator", &write).is_none());
    }

    #[test]
    fn chat_send_sync_is_registered_and_authorized() {
        let reg = MethodRegistry::new();
        assert!(reg.method_names().contains(&"chat.send_sync".to_string()));
        assert!(
            authorize_method("chat.send_sync", "operator", &scopes(&["operator.write"])).is_none()
        );
    }

    #[test]
    fn mcp_config_update_invalid_type_returns_invalid_message() {
        use crate::{
            auth::{AuthMode, ResolvedAuth},
            services::GatewayServices,
            state::GatewayState,
        };

        let reg = MethodRegistry::new();
        let ctx = MethodContext {
            request_id: "test".into(),
            method: "mcp.config.update".into(),
            params: serde_json::json!({
                "request_timeout_secs": "oops"
            }),
            client_conn_id: "conn-1".into(),
            client_role: "operator".into(),
            client_scopes: scopes(&["operator.write"]),
            caller: Caller::Interactive,
            state: GatewayState::new(
                ResolvedAuth {
                    mode: AuthMode::Token,
                    token: None,
                    password: None,
                },
                GatewayServices::noop(),
            ),
            channel: None,
        };
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("runtime");
        let resp = rt.block_on(reg.dispatch(ctx));
        assert!(!resp.ok);
        assert_eq!(
            resp.error.as_ref().map(|e| e.message.as_str()),
            Some("invalid 'request_timeout_secs' parameter: expected a positive integer")
        );
    }

    #[test]
    fn subscribe_method_authorized_with_write() {
        assert!(authorize_method("subscribe", "operator", &scopes(&["operator.write"])).is_none());
    }

    #[test]
    fn channel_join_authorized_with_write() {
        assert!(
            authorize_method("channel.join", "operator", &scopes(&["operator.write"])).is_none()
        );
    }

    #[test]
    fn system_describe_authorized_with_read() {
        assert!(
            authorize_method("system.describe", "operator", &scopes(&["operator.read"])).is_none()
        );
    }
}
