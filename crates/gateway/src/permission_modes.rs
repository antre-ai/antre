//! Per-session permission modes, enforced on every tool call.
//!
//! The tool registry's gate refuses side effects in plan mode and asks
//! before file edits in default mode, except edits that stay inside a
//! session's sandbox. Prompts that tools raise themselves (commands, MCP
//! calls, edits under `tools.fs.require_approval`) go through the approval
//! manager, whose reviewer follows the same mode: auto lets edits run and a
//! model judge the rest, bypass lets everything run except dangerous commands.

use std::{path::Path, sync::Arc};

use {
    antre_agents::{
        tool_gate::{GateDecision, ToolGate},
        tool_registry::AgentTool,
    },
    antre_protocol::PermissionMode,
    antre_tools::{
        approval::{ApprovalDecision, ApprovalManager, ReviewKind},
        exec::ApprovalBroadcaster,
    },
    async_trait::async_trait,
    serde_json::{Value, json},
    tracing::info,
};

use crate::state::GatewayState;

/// Tools with no side effect outside the conversation, allowed in plan mode.
const READ_ONLY_TOOLS: &[&str] = &[
    "Read",
    "Glob",
    "Grep",
    "ask_user",
    "calc",
    "cancel_spawn",
    "checkpoints_list",
    "exit_plan_mode",
    "firecrawl_scrape",
    "get_user_location",
    "mcp_list",
    "mcp_resource_read",
    "mcp_resources_list",
    "mcp_status",
    "memory_get",
    "memory_search",
    "nodes_describe",
    "nodes_list",
    "read_skill",
    "schedule_wakeup",
    "sessions_history",
    "sessions_list",
    "sessions_search",
    "shell_output",
    "show_map",
    "spawn_agent",
    "spawn_list",
    "spawn_result",
    "spawn_status",
    "task_list",
    "tool_search",
    "update_plan",
    "web_fetch",
    "web_search",
];

/// Tools that edit files.
const EDIT_TOOLS: &[&str] = &["Write", "Edit", "MultiEdit"];

pub(crate) fn is_read_only(tool: &str) -> bool {
    READ_ONLY_TOOLS.contains(&tool)
}

pub(crate) fn is_edit(tool: &str) -> bool {
    EDIT_TOOLS.contains(&tool)
}

/// The mode a session runs in: its own choice, else auto for sessions that
/// only turned `auto_approve` on, else the configured default.
pub(crate) fn resolve(
    chosen: Option<PermissionMode>,
    legacy_auto: Option<bool>,
    configured: PermissionMode,
) -> PermissionMode {
    chosen.unwrap_or(if legacy_auto == Some(true) {
        PermissionMode::Auto
    } else {
        configured
    })
}

pub(crate) async fn mode_for(state: &GatewayState, session_key: &str) -> PermissionMode {
    let configured = state.config().tools.permission_mode;
    let Some(metadata) = state.services.session_metadata.as_ref() else {
        return configured;
    };
    match metadata.get(session_key).await {
        Some(entry) => resolve(entry.permission_mode, entry.auto_approve, configured),
        None => configured,
    }
}

/// What the approval reviewer does with a prompt in `mode`: `Some(true)` runs
/// it, `None` leaves it to the auto-mode model or the user.
pub(crate) fn mode_allows_prompt(mode: PermissionMode, kind: ReviewKind) -> Option<bool> {
    match (mode, kind) {
        // Bypass never asks for sites: they stay blocked (`site_approval`).
        (PermissionMode::Bypass, ReviewKind::Plan | ReviewKind::Site) => None,
        (PermissionMode::Bypass, _) => Some(true),
        (PermissionMode::Auto, ReviewKind::FileChange) => Some(true),
        _ => None,
    }
}

pub(crate) const PLAN_MODE_REFUSAL: &str = "This session is in plan mode: it is read-only until \
the user approves a plan. Investigate with read-only tools, then call exit_plan_mode with your \
plan.";

fn edit_path(params: &Value) -> Option<&str> {
    params
        .get("file_path")
        .or_else(|| params.get("path"))
        .and_then(Value::as_str)
}

fn edit_description(tool: &str, params: &Value) -> String {
    format!("{tool} {}", edit_path(params).unwrap_or("a file"))
}

/// An edit inside a session's own sandbox filesystem touches nothing of the
/// host, so default mode lets it run.
async fn edit_stays_in_sandbox(state: &GatewayState, session_key: &str, params: &Value) -> bool {
    let (Some(router), Some(path)) = (state.sandbox_router.as_ref(), edit_path(params)) else {
        return false;
    };
    router
        .edit_stays_in_sandbox(session_key, Path::new(path))
        .await
}

/// The registry gate: plan mode refusals and default-mode edit prompts.
pub(crate) struct PermissionGate {
    state: Arc<GatewayState>,
    approvals: Arc<ApprovalManager>,
    broadcaster: Arc<dyn ApprovalBroadcaster>,
}

impl PermissionGate {
    pub(crate) fn new(
        state: Arc<GatewayState>,
        approvals: Arc<ApprovalManager>,
        broadcaster: Arc<dyn ApprovalBroadcaster>,
    ) -> Self {
        Self {
            state,
            approvals,
            broadcaster,
        }
    }
}

/// Decide a call from its mode alone. `None` means an edit that must be
/// put to the user first.
pub(crate) fn decide(
    mode: PermissionMode,
    tool: &str,
    tools_ask_for_edits: bool,
) -> Option<Result<(), &'static str>> {
    if mode == PermissionMode::Plan && !is_read_only(tool) {
        return Some(Err(PLAN_MODE_REFUSAL));
    }
    // With `tools.fs.require_approval` the edit tool asks on its own.
    if mode == PermissionMode::Default && is_edit(tool) && !tools_ask_for_edits {
        return None;
    }
    Some(Ok(()))
}

#[async_trait]
impl ToolGate for PermissionGate {
    async fn check(&self, tool: &str, params: Value) -> GateDecision {
        let Some(session_key) = params
            .get("_session_key")
            .and_then(Value::as_str)
            .map(str::to_string)
        else {
            return GateDecision::Allow(params);
        };
        let mode = mode_for(&self.state, &session_key).await;
        let tools_ask_for_edits = self.state.config().tools.fs.require_approval;
        match decide(mode, tool, tools_ask_for_edits) {
            Some(Ok(())) => GateDecision::Allow(params),
            Some(Err(reason)) => {
                #[cfg(feature = "metrics")]
                antre_metrics::counter!("antre_permission_mode_refusals_total", "mode" => mode.as_str())
                    .increment(1);
                GateDecision::Deny(reason.to_string())
            },
            None if edit_stays_in_sandbox(&self.state, &session_key, &params).await => {
                GateDecision::Allow(params)
            },
            None => {
                let description = edit_description(tool, &params);
                match self
                    .approvals
                    .request_and_wait(
                        ReviewKind::FileChange,
                        &description,
                        Some(&session_key),
                        Some(&self.broadcaster),
                    )
                    .await
                {
                    ApprovalDecision::Approved => GateDecision::Allow(params),
                    ApprovalDecision::Denied => {
                        GateDecision::Deny(format!("the user declined this edit: {description}"))
                    },
                    ApprovalDecision::Timeout => {
                        GateDecision::Deny(format!("approval timed out for: {description}"))
                    },
                }
            },
        }
    }
}

/// Set a session's mode and tell clients through the session event.
pub(crate) async fn set_mode(
    state: &GatewayState,
    session_key: &str,
    mode: Option<PermissionMode>,
) {
    if let Some(metadata) = state.services.session_metadata.as_ref() {
        metadata.set_permission_mode(session_key, mode).await;
        if mode.is_some() {
            metadata.set_auto_approve(session_key, None).await;
        }
    }
}

/// `exit_plan_mode`: the agent asks the user to approve its plan. Approved,
/// the session leaves plan mode and the agent can carry it out.
pub(crate) struct ExitPlanModeTool {
    state: Arc<GatewayState>,
    approvals: Arc<ApprovalManager>,
    broadcaster: Arc<dyn ApprovalBroadcaster>,
}

impl ExitPlanModeTool {
    pub(crate) fn new(
        state: Arc<GatewayState>,
        approvals: Arc<ApprovalManager>,
        broadcaster: Arc<dyn ApprovalBroadcaster>,
    ) -> Self {
        Self {
            state,
            approvals,
            broadcaster,
        }
    }
}

/// The mode a session moves to once its plan is approved.
pub(crate) fn mode_after_plan(configured: PermissionMode) -> PermissionMode {
    match configured {
        PermissionMode::Plan => PermissionMode::Default,
        other => other,
    }
}

#[async_trait]
impl AgentTool for ExitPlanModeTool {
    fn name(&self) -> &str {
        "exit_plan_mode"
    }

    fn description(&self) -> &str {
        "In plan mode, present your plan to the user for approval. Use it once you have \
         investigated enough to say what you will change. If the user approves, the session \
         leaves plan mode and you can carry out the plan; if not, revise it."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "plan": {
                    "type": "string",
                    "description": "The plan, in Markdown: what you will change and how you will check it."
                }
            },
            "required": ["plan"]
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let session_key = params
            .get("_session_key")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("exit_plan_mode needs a session"))?
            .to_string();
        let plan = params
            .get("plan")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|plan| !plan.is_empty())
            .ok_or_else(|| anyhow::anyhow!("missing 'plan'"))?;
        if mode_for(&self.state, &session_key).await != PermissionMode::Plan {
            return Ok(json!({ "approved": true, "note": "the session is not in plan mode" }));
        }
        let decision = self
            .approvals
            .request_and_wait(
                ReviewKind::Plan,
                &format!("Approve this plan and leave plan mode?\n\n{plan}"),
                Some(&session_key),
                Some(&self.broadcaster),
            )
            .await;
        if decision != ApprovalDecision::Approved {
            return Ok(json!({
                "approved": false,
                "message": "The user did not approve the plan. Stay in plan mode, ask what to change, and revise it."
            }));
        }
        let next = mode_after_plan(self.state.config().tools.permission_mode);
        set_mode(&self.state, &session_key, Some(next)).await;
        info!(session = %session_key, mode = next.as_str(), "plan approved; leaving plan mode");
        Ok(json!({ "approved": true, "mode": next.as_str() }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_session_choice_wins_then_legacy_auto_then_config() {
        let configured = PermissionMode::Auto;
        assert_eq!(
            resolve(Some(PermissionMode::Plan), Some(true), configured),
            PermissionMode::Plan
        );
        assert_eq!(resolve(None, Some(true), configured), PermissionMode::Auto);
        assert_eq!(resolve(None, Some(false), configured), configured);
        assert_eq!(
            resolve(None, Some(false), PermissionMode::Plan),
            PermissionMode::Plan
        );
        assert_eq!(
            resolve(None, None, PermissionMode::Default),
            PermissionMode::Default
        );
    }

    #[test]
    fn plan_mode_only_runs_read_only_tools() {
        for tool in [
            "Read",
            "Grep",
            "web_search",
            "update_plan",
            "exit_plan_mode",
            "spawn_agent",
        ] {
            assert_eq!(
                decide(PermissionMode::Plan, tool, false),
                Some(Ok(())),
                "{tool}"
            );
        }
        for tool in [
            "Write",
            "Edit",
            "exec",
            "process",
            "browser",
            "cron",
            "mcp__fs__write",
        ] {
            assert_eq!(
                decide(PermissionMode::Plan, tool, false),
                Some(Err(PLAN_MODE_REFUSAL)),
                "{tool}"
            );
        }
    }

    #[test]
    fn default_mode_asks_for_edits_unless_the_tool_already_does() {
        assert_eq!(decide(PermissionMode::Default, "Edit", false), None);
        assert_eq!(decide(PermissionMode::Default, "Edit", true), Some(Ok(())));
        assert_eq!(decide(PermissionMode::Default, "exec", false), Some(Ok(())));
        for mode in [PermissionMode::Auto, PermissionMode::Bypass] {
            assert_eq!(decide(mode, "Write", false), Some(Ok(())), "{mode:?}");
            assert_eq!(decide(mode, "exec", false), Some(Ok(())), "{mode:?}");
        }
    }

    #[test]
    fn prompts_follow_the_mode() {
        use ReviewKind::{Command, FileChange, McpTool, Plan};
        assert_eq!(
            mode_allows_prompt(PermissionMode::Bypass, Command),
            Some(true)
        );
        assert_eq!(
            mode_allows_prompt(PermissionMode::Bypass, McpTool),
            Some(true)
        );
        assert_eq!(mode_allows_prompt(PermissionMode::Bypass, Plan), None);
        assert_eq!(
            mode_allows_prompt(PermissionMode::Auto, FileChange),
            Some(true)
        );
        assert_eq!(mode_allows_prompt(PermissionMode::Auto, Command), None);
        assert_eq!(
            mode_allows_prompt(PermissionMode::Default, FileChange),
            None
        );
        assert_eq!(mode_allows_prompt(PermissionMode::Plan, Plan), None);
        for mode in [
            PermissionMode::Bypass,
            PermissionMode::Auto,
            PermissionMode::Default,
        ] {
            assert_eq!(mode_allows_prompt(mode, ReviewKind::Site), None, "{mode:?}");
        }
    }

    #[test]
    fn device_control_asks_except_in_bypass() {
        let kind = ReviewKind::DeviceControl;
        assert_eq!(mode_allows_prompt(PermissionMode::Bypass, kind), Some(true));
        for mode in [PermissionMode::Default, PermissionMode::Auto] {
            assert_eq!(mode_allows_prompt(mode, kind), None, "{mode:?}");
        }
        assert!(!is_read_only("emulator") && !is_read_only("desktop"));
    }

    #[test]
    fn leaving_plan_mode_never_lands_in_plan_mode() {
        assert_eq!(
            mode_after_plan(PermissionMode::Plan),
            PermissionMode::Default
        );
        assert_eq!(mode_after_plan(PermissionMode::Auto), PermissionMode::Auto);
    }

    #[test]
    fn edits_are_described_by_their_path() {
        assert_eq!(
            edit_description("Edit", &json!({ "file_path": "src/main.rs" })),
            "Edit src/main.rs"
        );
        assert_eq!(edit_description("Write", &json!({})), "Write a file");
    }
}
