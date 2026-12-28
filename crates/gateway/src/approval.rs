//! Live approval service and broadcaster for the gateway.

use std::{borrow::Cow, sync::Arc};

use {
    async_trait::async_trait,
    serde_json::Value,
    tracing::{info, warn},
};

use {
    antre_channels::ChannelReplyTarget,
    antre_sessions::metadata::SessionEntry,
    antre_tools::{
        approval::{ApprovalDecision, ApprovalManager, PendingApprovalView, always_options},
        exec::ApprovalBroadcaster,
    },
};

use crate::{
    broadcast::{BroadcastOpts, broadcast},
    services::{ExecApprovalService, ServiceResult},
    state::GatewayState,
};

/// Live approval service backed by an `ApprovalManager`.
pub struct LiveExecApprovalService {
    manager: Arc<ApprovalManager>,
}

impl LiveExecApprovalService {
    pub fn new(manager: Arc<ApprovalManager>) -> Self {
        Self { manager }
    }
}

#[async_trait]
impl ExecApprovalService for LiveExecApprovalService {
    async fn get(&self) -> ServiceResult {
        Ok(serde_json::json!({
            "mode": self.manager.mode,
            "securityLevel": self.manager.security_level,
        }))
    }

    async fn set(&self, _params: Value) -> ServiceResult {
        // Config mutation not yet implemented.
        Ok(serde_json::json!({}))
    }

    async fn node_get(&self, _params: Value) -> ServiceResult {
        Ok(serde_json::json!({ "mode": self.manager.mode }))
    }

    async fn node_set(&self, _params: Value) -> ServiceResult {
        Ok(serde_json::json!({}))
    }

    async fn request(&self, _params: Value) -> ServiceResult {
        let requests = if let Some(session_key) = _params.get("sessionKey").and_then(|v| v.as_str())
        {
            self.manager.pending_requests_for_session(session_key).await
        } else {
            self.manager.pending_requests().await
        };
        let pending = requests
            .iter()
            .map(|request| request.id.clone())
            .collect::<Vec<_>>();
        Ok(serde_json::json!({
            "pending": pending,
            "requests": requests,
        }))
    }

    async fn resolve(&self, params: Value) -> ServiceResult {
        let id = params
            .get("requestId")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'requestId'".to_string())?;

        let decision_str = params
            .get("decision")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'decision'".to_string())?;

        let decision = match decision_str {
            "approved" => ApprovalDecision::Approved,
            "denied" => ApprovalDecision::Denied,
            _ => return Err(format!("invalid decision: {decision_str}").into()),
        };

        // "Always allow" sends the allowlist entry to store as `command`.
        let always = params.get("command").and_then(|v| v.as_str());

        info!(id, ?decision, "resolving approval request");
        let remembered = self.manager.resolve(id, decision, always).await;

        Ok(serde_json::json!({ "ok": true, "remembered": remembered }))
    }

    async fn allowlist(&self) -> ServiceResult {
        Ok(serde_json::json!({ "entries": self.manager.allowlist().await }))
    }

    async fn remove_allowlist_entry(&self, params: Value) -> ServiceResult {
        let entry = params
            .get("entry")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'entry'".to_string())?;
        let removed = self
            .manager
            .revoke(entry)
            .await
            .map_err(|error| error.to_string())?;
        info!(entry, removed, "revoked exec allowlist entry");
        Ok(serde_json::json!({ "removed": removed }))
    }
}

/// Broadcasts approval requests to connected WebSocket clients.
pub struct GatewayApprovalBroadcaster {
    state: Arc<GatewayState>,
}

impl GatewayApprovalBroadcaster {
    pub fn new(state: Arc<GatewayState>) -> Self {
        Self { state }
    }

    /// Ask in the chat the session is bound to, with buttons where the
    /// channel has them. Web sessions have no chat and are skipped.
    async fn ask_origin_channel(&self, request: &PendingApprovalView) -> anyhow::Result<()> {
        let prompt = crate::channel_prompts::build::approval_prompt(
            &request.command,
            approval_time_left(request.expires_at_ms),
        );
        self.state
            .channel_prompts
            .ask(
                &self.state,
                request.session_key.as_deref(),
                prompt,
                crate::channel_prompts::PromptHandler::Approval {
                    request_id: request.id.clone(),
                    command: request.command.clone(),
                },
            )
            .await?;
        Ok(())
    }
}

/// How long a pending approval has left; requests broadcast without an
/// expiry use the approval manager's default timeout.
fn approval_time_left(expires_at_ms: u64) -> std::time::Duration {
    const DEFAULT_APPROVAL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);
    if expires_at_ms == 0 {
        return DEFAULT_APPROVAL_TIMEOUT;
    }
    let now_ms = u64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
        .unwrap_or_default();
    std::time::Duration::from_millis(expires_at_ms.saturating_sub(now_ms))
}

/// The chat a session is bound to, if any.
pub(crate) async fn session_channel_target(
    state: &GatewayState,
    session_key: Option<&str>,
) -> Option<ChannelReplyTarget> {
    let session_key = session_key?;
    let session_metadata = state.services.session_metadata.as_ref()?;
    session_metadata
        .get(session_key)
        .await
        .and_then(|entry| channel_reply_target_for_entry(&entry))
}

#[async_trait]
impl ApprovalBroadcaster for GatewayApprovalBroadcaster {
    async fn broadcast_request(
        &self,
        request_id: &str,
        command: &str,
        session_key: Option<&str>,
    ) -> antre_tools::Result<()> {
        self.broadcast_pending(&PendingApprovalView {
            id: request_id.to_string(),
            command: command.to_string(),
            reason: None,
            session_key: session_key.map(str::to_string),
            expires_at_ms: 0,
            always_options: always_options(command),
            site: None,
        })
        .await
    }

    async fn broadcast_pending(&self, request: &PendingApprovalView) -> antre_tools::Result<()> {
        let session_key = request.session_key.as_deref();
        broadcast(
            &self.state,
            "exec.approval.requested",
            approval_requested_payload(request),
            BroadcastOpts::default(),
        )
        .await;
        if let Err(error) = self.ask_origin_channel(request).await {
            warn!(%error, session_key, request_id = %request.id, "failed to notify originating channel about approval");
        }
        Ok(())
    }

    async fn broadcast_resolved(
        &self,
        request_id: &str,
        decision: &ApprovalDecision,
        session_key: Option<&str>,
    ) -> antre_tools::Result<()> {
        broadcast(
            &self.state,
            "exec.approval.resolved",
            approval_resolved_payload(request_id, decision, session_key),
            BroadcastOpts::default(),
        )
        .await;
        self.state
            .channel_prompts
            .close_approval(&self.state, request_id, |command| match decision {
                ApprovalDecision::Timeout => {
                    format!("The approval request for `{command}` expired; it did not run.")
                },
                ApprovalDecision::Approved => {
                    format!("`{command}` was approved from another place.")
                },
                ApprovalDecision::Denied => format!("`{command}` was denied from another place."),
            })
            .await;
        Ok(())
    }
}

fn approval_requested_payload(request: &PendingApprovalView) -> Value {
    let expires_at_ms = (request.expires_at_ms > 0).then_some(request.expires_at_ms);
    serde_json::json!({
        "requestId": request.id,
        "command": request.command,
        "reason": request.reason,
        "sessionKey": request.session_key,
        "expiresAtMs": expires_at_ms,
        "alwaysOptions": request.always_options,
        "site": request.site,
    })
}

fn approval_resolved_payload(
    request_id: &str,
    decision: &ApprovalDecision,
    session_key: Option<&str>,
) -> Value {
    serde_json::json!({
        "requestId": request_id,
        "decision": decision,
        "sessionKey": session_key,
    })
}

/// Truncate a command string for safe display in channel notifications.
/// Prevents leaking full command text (which may contain secrets) to group chats.
pub(crate) const MAX_COMMAND_PREVIEW_LEN: usize = 80;

pub(crate) fn truncate_command_preview(command: &str, max_len: usize) -> Cow<'_, str> {
    if command.len() <= max_len {
        Cow::Borrowed(command)
    } else {
        Cow::Owned(format!(
            "{}…",
            &command[..command.floor_char_boundary(max_len)]
        ))
    }
}

fn channel_reply_target_for_entry(entry: &SessionEntry) -> Option<ChannelReplyTarget> {
    entry
        .channel_binding
        .as_deref()
        .and_then(|binding| serde_json::from_str(binding).ok())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_live_service_resolve() {
        let mgr = Arc::new(ApprovalManager::default());
        let svc = LiveExecApprovalService::new(Arc::clone(&mgr));

        // Create a pending request.
        let (id, mut rx) = mgr.create_request("rm -rf /", Some("session:test")).await;

        // Resolve via the service.
        let result = svc
            .resolve(serde_json::json!({
                "requestId": id,
                "decision": "denied",
            }))
            .await;
        assert!(result.is_ok());

        // The receiver should get Denied.
        let decision = rx.try_recv().unwrap();
        assert_eq!(decision, ApprovalDecision::Denied);
    }

    #[test]
    fn requested_payload_carries_session_and_expiry() {
        let payload = approval_requested_payload(&PendingApprovalView {
            id: "r1".into(),
            command: "make".into(),
            reason: None,
            session_key: Some("s1".into()),
            expires_at_ms: 42,
            always_options: always_options("make"),
            site: None,
        });
        assert_eq!(payload["requestId"], "r1");
        assert_eq!(payload["sessionKey"], "s1");
        assert_eq!(payload["expiresAtMs"], 42);
        assert_eq!(payload["alwaysOptions"], serde_json::json!(["make"]));
        assert!(payload["site"].is_null());

        let without_expiry = approval_requested_payload(&PendingApprovalView {
            id: "r2".into(),
            command: "make".into(),
            reason: None,
            session_key: None,
            expires_at_ms: 0,
            always_options: Vec::new(),
            site: None,
        });
        assert!(without_expiry["expiresAtMs"].is_null());
    }

    #[test]
    fn resolved_payload_names_the_decision() {
        let payload = approval_resolved_payload("r1", &ApprovalDecision::Timeout, Some("s1"));
        assert_eq!(payload["requestId"], "r1");
        assert_eq!(payload["decision"], "timeout");
        assert_eq!(payload["sessionKey"], "s1");
    }

    #[tokio::test]
    async fn test_live_service_get() {
        let mgr = Arc::new(ApprovalManager::default());
        let svc = LiveExecApprovalService::new(mgr);
        let result = svc.get().await.unwrap();
        // Default mode is on-miss.
        assert_eq!(result["mode"], "on-miss");
    }

    #[tokio::test]
    async fn test_live_service_request_filters_by_session() {
        let mgr = Arc::new(ApprovalManager::default());
        let svc = LiveExecApprovalService::new(Arc::clone(&mgr));
        let _ = mgr.create_request("echo one", Some("session:a")).await;
        let _ = mgr.create_request("echo two", Some("session:b")).await;

        let result = svc
            .request(serde_json::json!({ "sessionKey": "session:a" }))
            .await
            .unwrap();
        let requests = result["requests"]
            .as_array()
            .expect("requests should be an array");
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0]["session_key"], "session:a");
        assert_eq!(requests[0]["command"], "echo one");
    }

    #[test]
    fn test_channel_reply_target_for_entry_parses_channel_binding() {
        let entry = SessionEntry {
            id: "1".into(),
            key: "telegram:bot-main:-100123".into(),
            label: None,
            model: None,
            account_id: None,
            created_at: 0,
            updated_at: 0,
            message_count: 0,
            last_seen_message_count: 0,
            project_id: None,
            archived: false,
            worktree_branch: None,
            sandbox_enabled: None,
            sandbox_image: None,
            sandbox_backend: None,
            sandbox_network: None,
            channel_binding: Some(
                serde_json::json!({
                    "channel_type": "telegram",
                    "account_id": "bot-main",
                    "chat_id": "-100123",
                    "thread_id": "42"
                })
                .to_string(),
            ),
            parent_session_key: None,
            fork_point: None,
            mcp_disabled: None,
            auto_approve: None,
            permission_mode: None,
            preview: None,
            agent_id: None,
            mode_id: None,
            node_id: None,
            external_agent_kind: None,
            external_session_id: None,
            external_agent_id: None,
            api_key_id: None,
            version: 0,
        };

        let target = channel_reply_target_for_entry(&entry).expect("expected channel target");
        assert_eq!(target.account_id, "bot-main");
        assert_eq!(target.outbound_to(), "-100123:42");
    }

    #[test]
    fn test_channel_reply_target_for_entry_rejects_invalid_binding() {
        let entry = SessionEntry {
            id: "1".into(),
            key: "session:abc".into(),
            label: None,
            model: None,
            account_id: None,
            created_at: 0,
            updated_at: 0,
            message_count: 0,
            last_seen_message_count: 0,
            project_id: None,
            archived: false,
            worktree_branch: None,
            sandbox_enabled: None,
            sandbox_image: None,
            sandbox_backend: None,
            sandbox_network: None,
            channel_binding: Some("{not-json".into()),
            parent_session_key: None,
            fork_point: None,
            mcp_disabled: None,
            auto_approve: None,
            permission_mode: None,
            preview: None,
            agent_id: None,
            mode_id: None,
            node_id: None,
            external_agent_kind: None,
            external_session_id: None,
            external_agent_id: None,
            api_key_id: None,
            version: 0,
        };

        assert!(channel_reply_target_for_entry(&entry).is_none());
    }

    #[test]
    fn truncate_command_preview_short_command_unchanged() {
        let short = "git status";
        assert_eq!(truncate_command_preview(short, 80).as_ref(), short);
    }

    #[test]
    fn truncate_command_preview_long_command_truncated() {
        let long = "a]".repeat(50); // 100 chars
        let preview = truncate_command_preview(&long, 80);
        assert!(preview.ends_with('…'));
        // 80 chars of content + 3 bytes for '…'
        assert_eq!(preview.len(), 83);
    }

    #[test]
    fn truncate_command_preview_exact_length_unchanged() {
        let exact = "a".repeat(80);
        assert_eq!(truncate_command_preview(&exact, 80).as_ref(), exact);
    }

    #[test]
    fn truncate_command_preview_respects_utf8_boundaries() {
        let long = "é".repeat(60);
        let preview = truncate_command_preview(&long, 81);
        assert_eq!(preview.as_ref(), format!("{}…", "é".repeat(40)));
    }
}
