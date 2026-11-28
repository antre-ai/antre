use std::sync::{Arc, OnceLock};

use {
    antre_external_agents::{AcpPermissionHandler, AcpPermissionOptionKind, AcpPermissionRequest},
    async_trait::async_trait,
};

use antre_tools::{
    approval::{ApprovalDecision, ApprovalManager, ReviewKind},
    exec::ApprovalBroadcaster,
};

/// Puts ACP permission requests in the same approval queue as Antre's own
/// tools: the session's auto mode reviews them first, then the user decides
/// from the approval card or the bound channel.
pub(super) struct GatewayAcpPermissionHandler {
    approval_manager: Arc<ApprovalManager>,
    /// Set once the gateway state exists, after the agent service is built.
    broadcaster: Arc<OnceLock<Arc<dyn ApprovalBroadcaster>>>,
}

impl GatewayAcpPermissionHandler {
    pub(super) fn new(
        approval_manager: Arc<ApprovalManager>,
        broadcaster: Arc<OnceLock<Arc<dyn ApprovalBroadcaster>>>,
    ) -> Self {
        Self {
            approval_manager,
            broadcaster,
        }
    }
}

pub(super) fn permission_command(request: &AcpPermissionRequest) -> String {
    request.tool_call.clone()
}

#[async_trait]
impl AcpPermissionHandler for GatewayAcpPermissionHandler {
    async fn select_option(&self, request: AcpPermissionRequest) -> anyhow::Result<Option<String>> {
        let command = permission_command(&request);
        let session_key = request.antre_session_key.as_deref();
        tracing::info!(
            session_key,
            acp_session = %request.acp_session_id,
            "ACP permission requested"
        );
        let decision = self
            .approval_manager
            .request_and_wait(
                ReviewKind::AgentAction,
                &command,
                session_key,
                self.broadcaster.get(),
            )
            .await;
        match decision {
            ApprovalDecision::Approved => Ok(select_allowed_acp_option(&request)),
            ApprovalDecision::Denied | ApprovalDecision::Timeout => {
                Ok(select_rejected_acp_option(&request))
            },
        }
    }
}

pub(super) fn select_allowed_acp_option(request: &AcpPermissionRequest) -> Option<String> {
    request
        .options
        .iter()
        .find(|option| option.kind == AcpPermissionOptionKind::AllowOnce)
        .or_else(|| {
            request
                .options
                .iter()
                .find(|option| option.kind == AcpPermissionOptionKind::AllowAlways)
        })
        .map(|option| option.id.clone())
}

pub(super) fn select_rejected_acp_option(request: &AcpPermissionRequest) -> Option<String> {
    request
        .options
        .iter()
        .find(|option| option.kind == AcpPermissionOptionKind::RejectOnce)
        .or_else(|| {
            request
                .options
                .iter()
                .find(|option| option.kind == AcpPermissionOptionKind::RejectAlways)
        })
        .map(|option| option.id.clone())
}
