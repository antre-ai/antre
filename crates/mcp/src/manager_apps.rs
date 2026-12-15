//! Tool calls requested by MCP App views (`tools/call` from a `ui://` view).
//!
//! A view is HTML served by the MCP server and runs in the user's browser, so
//! its calls are never trusted: every call asks the user, whatever the server's
//! tier, and only reaches tools of the server that served the view.

use {
    serde::Deserialize,
    serde_json::{Map, Value},
    tracing::{info, warn},
};

use crate::{
    error::{Error, Result},
    host::{ToolApproval, ToolApprovalRequest, ToolCallOrigin},
    manager::McpManager,
    registry::McpTrustTier,
    sampling::CallContext,
    types::{McpManagerError, ToolsCallResult},
};

/// Largest argument object a view may send, serialized.
pub const MAX_APP_CALL_ARGUMENTS_BYTES: usize = 64 * 1024;

/// A `tools/call` request from an MCP App view.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppToolCall {
    /// The server that served the view; the only server the call may reach.
    pub server: String,
    pub tool: String,
    #[serde(default)]
    pub arguments: Map<String, Value>,
    #[serde(default)]
    pub session_key: Option<String>,
}

impl AppToolCall {
    /// Shape checks that need no server state.
    pub fn validate(&self) -> Result<()> {
        if self.server.is_empty() || self.tool.is_empty() {
            return Err(Error::message("'server' and 'tool' are required"));
        }
        if self.tool.len() > 256 {
            return Err(Error::message("tool name is too long"));
        }
        let size = serde_json::to_vec(&self.arguments)
            .map(|bytes| bytes.len())
            .unwrap_or(usize::MAX);
        if size > MAX_APP_CALL_ARGUMENTS_BYTES {
            return Err(Error::message("tool arguments are too large"));
        }
        Ok(())
    }

    /// Arguments as sent to the server: internal `_` keys and nulls removed,
    /// like agent calls.
    fn server_arguments(&self) -> Value {
        Value::Object(
            self.arguments
                .iter()
                .filter(|(key, value)| !key.starts_with('_') && !value.is_null())
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect(),
        )
    }
}

/// A request a view made that the browser handled on its own (open a link,
/// fill the composer) or refused, reported so it reaches the server log.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppViewEvent {
    pub server: String,
    pub action: AppViewAction,
    pub outcome: AppViewOutcome,
    /// Host of an opened link, or the refused method; never message text.
    #[serde(default)]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AppViewAction {
    CallTool,
    OpenLink,
    Message,
    /// Any method the host does not offer.
    Other,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AppViewOutcome {
    Done,
    Cancelled,
    Invalid,
    Busy,
    RateLimited,
    Unsupported,
}

impl AppViewAction {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::CallTool => "call-tool",
            Self::OpenLink => "open-link",
            Self::Message => "message",
            Self::Other => "other",
        }
    }
}

impl AppViewOutcome {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Done => "done",
            Self::Cancelled => "cancelled",
            Self::Invalid => "invalid",
            Self::Busy => "busy",
            Self::RateLimited => "rate-limited",
            Self::Unsupported => "unsupported",
        }
    }
}

const MAX_EVENT_FIELD: usize = 200;

fn clipped(text: &str) -> &str {
    match text.char_indices().nth(MAX_EVENT_FIELD) {
        Some((index, _)) => &text[..index],
        None => text,
    }
}

impl AppViewEvent {
    /// Write the event to the log. Fields come from the browser and are
    /// clipped.
    pub fn record(&self) {
        let server = clipped(&self.server);
        let detail = self.detail.as_deref().map(clipped).unwrap_or_default();
        match self.outcome {
            AppViewOutcome::Done | AppViewOutcome::Cancelled => {
                info!(
                    server,
                    action = self.action.as_str(),
                    outcome = self.outcome.as_str(),
                    detail,
                    "MCP App view request"
                );
            },
            _ => {
                warn!(
                    server,
                    action = self.action.as_str(),
                    outcome = self.outcome.as_str(),
                    detail,
                    "MCP App view request refused"
                );
            },
        }
    }
}

/// Tier shown on the approval card: an untrusted server stays untrusted,
/// any other is asked about like an `ask` server.
fn approval_tier(server_tier: McpTrustTier) -> McpTrustTier {
    if server_tier == McpTrustTier::Untrusted {
        McpTrustTier::Untrusted
    } else {
        McpTrustTier::Ask
    }
}

#[cfg_attr(not(feature = "metrics"), allow(unused_variables))]
fn record_outcome(server: &str, outcome: &'static str) {
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(
        antre_metrics::mcp::APP_TOOL_CALLS_TOTAL,
        antre_metrics::labels::SERVER => server.to_string(),
        "outcome" => outcome
    )
    .increment(1);
}

impl McpManager {
    /// Run a tool for an MCP App view after the user approves it.
    #[tracing::instrument(skip(self, call), fields(server = %call.server, tool = %call.tool))]
    pub async fn call_tool_for_app(&self, call: AppToolCall) -> Result<ToolsCallResult> {
        call.validate()?;
        let (slot, trust) = {
            let inner = self.inner.read().await;
            let slot = inner.clients.get(&call.server).cloned().ok_or_else(|| {
                McpManagerError::ServerNotFound {
                    server: call.server.clone(),
                }
            })?;
            let tool = inner
                .tools
                .get(&call.server)
                .and_then(|tools| tools.iter().find(|tool| tool.name == call.tool))
                .ok_or_else(|| {
                    Error::message(format!(
                        "MCP server '{}' has no tool '{}'",
                        call.server, call.tool
                    ))
                })?;
            if !tool.is_app_visible() {
                return Err(Error::message(format!(
                    "tool '{}' is not available to app views",
                    call.tool
                )));
            }
            let trust = inner
                .registry
                .get(&call.server)
                .or_else(|| inner.managed.get(&call.server))
                .map(|config| config.trust)
                .unwrap_or_default();
            (slot, trust)
        };

        let approver = self.host.approver.get().ok_or_else(|| {
            Error::message("app tool calls need approval but no approver is available")
        })?;
        let arguments = call.server_arguments();
        let request = ToolApprovalRequest {
            server: call.server.clone(),
            tool: call.tool.clone(),
            trust: approval_tier(trust),
            arguments: arguments.clone(),
            session_key: call.session_key.clone(),
            origin: ToolCallOrigin::AppView,
        };
        if approver.approve(request).await? == ToolApproval::Denied {
            info!(server = %call.server, tool = %call.tool, "MCP App tool call denied");
            record_outcome(&call.server, "denied");
            return Err(Error::message(format!(
                "the user did not approve '{}'",
                call.tool
            )));
        }

        let client = slot.read_client().await.ok_or_else(|| {
            Error::message(format!("MCP server '{}' is not running", call.server))
        })?;
        let _context = self.host.contexts.enter(&call.server, CallContext {
            session_key: call.session_key.clone(),
        });
        let result = client.call_tool(&call.tool, arguments).await;
        match &result {
            Ok(result) => {
                info!(server = %call.server, tool = %call.tool, is_error = result.is_error, "MCP App tool call ran");
                record_outcome(&call.server, "ran");
            },
            Err(error) => {
                warn!(server = %call.server, tool = %call.tool, %error, "MCP App tool call failed");
                record_outcome(&call.server, "failed");
            },
        }
        result
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use {
        async_trait::async_trait,
        serde_json::json,
        tokio::sync::{Mutex as AsyncMutex, RwLock},
    };

    use {
        super::*,
        crate::{
            client::McpClientState,
            client_slot::ClientSlot,
            host::McpToolApprover,
            registry::{McpRegistry, McpServerConfig},
            traits::McpClientTrait,
            types::{McpToolDef, ToolContent},
        },
    };

    struct FakeClient {
        tools: Vec<McpToolDef>,
        calls: Arc<AsyncMutex<Vec<(String, Value)>>>,
    }

    #[async_trait]
    impl McpClientTrait for FakeClient {
        fn server_name(&self) -> &str {
            "apps"
        }

        fn state(&self) -> McpClientState {
            McpClientState::Ready
        }

        fn tools(&self) -> &[McpToolDef] {
            &self.tools
        }

        async fn list_tools(&mut self) -> Result<&[McpToolDef]> {
            Ok(&self.tools)
        }

        async fn call_tool(&self, name: &str, arguments: Value) -> Result<ToolsCallResult> {
            self.calls.lock().await.push((name.into(), arguments));
            Ok(ToolsCallResult {
                content: vec![ToolContent::Text {
                    text: "done".into(),
                }],
                is_error: false,
            })
        }

        async fn is_alive(&self) -> bool {
            true
        }

        async fn shutdown(&mut self) {}
    }

    struct Approver {
        answer: ToolApproval,
        seen: Mutex<Vec<ToolApprovalRequest>>,
    }

    #[async_trait]
    impl McpToolApprover for Approver {
        async fn approve(&self, request: ToolApprovalRequest) -> Result<ToolApproval> {
            self.seen.lock().unwrap().push(request);
            Ok(self.answer)
        }
    }

    fn tool(name: &str, visibility: Option<Value>) -> McpToolDef {
        McpToolDef {
            name: name.into(),
            meta: visibility.map(|visibility| json!({ "ui": { "visibility": visibility } })),
            ..Default::default()
        }
    }

    struct Fixture {
        manager: McpManager,
        approver: Arc<Approver>,
        calls: Arc<AsyncMutex<Vec<(String, Value)>>>,
    }

    async fn fixture(trust: McpTrustTier, answer: ToolApproval, with_approver: bool) -> Fixture {
        let mut registry = McpRegistry::new();
        registry.servers.insert("apps".into(), McpServerConfig {
            command: "x".into(),
            trust,
            ..Default::default()
        });
        let manager = McpManager::new(registry);
        let approver = Arc::new(Approver {
            answer,
            seen: Mutex::default(),
        });
        if with_approver {
            manager.set_tool_approver(Arc::clone(&approver) as Arc<dyn McpToolApprover>);
        }
        let calls = Arc::new(AsyncMutex::new(Vec::new()));
        let tools = vec![
            tool("refresh", None),
            tool("app_only", Some(json!(["app"]))),
            tool("model_only", Some(json!(["model"]))),
        ];
        {
            let mut inner = manager.inner.write().await;
            inner.tools.insert("apps".into(), tools.clone());
            let client: Arc<RwLock<dyn McpClientTrait>> = Arc::new(RwLock::new(FakeClient {
                tools,
                calls: Arc::clone(&calls),
            }));
            inner
                .clients
                .insert("apps".into(), Arc::new(ClientSlot::with_client(client)));
        }
        Fixture {
            manager,
            approver,
            calls,
        }
    }

    fn call(server: &str, tool: &str, arguments: Value) -> AppToolCall {
        serde_json::from_value(json!({
            "server": server,
            "tool": tool,
            "arguments": arguments,
            "sessionKey": "main",
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn approved_call_runs_and_asks_as_an_ask_server_even_when_trusted() {
        let fx = fixture(McpTrustTier::Trusted, ToolApproval::Once, true).await;
        let result = fx
            .manager
            .call_tool_for_app(call(
                "apps",
                "refresh",
                json!({"q": 1, "_session_key": "x", "n": null}),
            ))
            .await
            .unwrap();
        assert!(!result.is_error);
        {
            let seen = fx.approver.seen.lock().unwrap();
            assert_eq!(seen.len(), 1);
            assert_eq!(seen[0].trust, McpTrustTier::Ask);
            assert_eq!(seen[0].origin, ToolCallOrigin::AppView);
            assert_eq!(seen[0].session_key.as_deref(), Some("main"));
            assert_eq!(seen[0].arguments, json!({"q": 1}));
        }
        assert_eq!(*fx.calls.lock().await, vec![(
            "refresh".to_string(),
            json!({"q": 1})
        )]);
    }

    #[tokio::test]
    async fn untrusted_server_keeps_its_tier_on_the_card() {
        let fx = fixture(McpTrustTier::Untrusted, ToolApproval::Once, true).await;
        fx.manager
            .call_tool_for_app(call("apps", "app_only", json!({})))
            .await
            .unwrap();
        assert_eq!(
            fx.approver.seen.lock().unwrap()[0].trust,
            McpTrustTier::Untrusted
        );
    }

    #[tokio::test]
    async fn denied_call_does_not_run() {
        let fx = fixture(McpTrustTier::Trusted, ToolApproval::Denied, true).await;
        let error = fx
            .manager
            .call_tool_for_app(call("apps", "refresh", json!({})))
            .await
            .unwrap_err();
        assert!(error.to_string().contains("did not approve"));
        assert!(fx.calls.lock().await.is_empty());
    }

    #[tokio::test]
    async fn always_allow_is_not_remembered() {
        let fx = fixture(McpTrustTier::Remember, ToolApproval::Always, true).await;
        fx.manager
            .call_tool_for_app(call("apps", "refresh", json!({})))
            .await
            .unwrap();
        fx.manager
            .call_tool_for_app(call("apps", "refresh", json!({})))
            .await
            .unwrap();
        assert_eq!(fx.approver.seen.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn refuses_other_servers_unknown_and_model_only_tools() {
        let fx = fixture(McpTrustTier::Trusted, ToolApproval::Once, true).await;
        for (server, tool) in [
            ("other", "refresh"),
            ("apps", "missing"),
            ("apps", "model_only"),
        ] {
            assert!(
                fx.manager
                    .call_tool_for_app(call(server, tool, json!({})))
                    .await
                    .is_err(),
                "{server}/{tool} must be refused"
            );
        }
        assert!(fx.approver.seen.lock().unwrap().is_empty());
        assert!(fx.calls.lock().await.is_empty());
    }

    #[tokio::test]
    async fn refuses_without_approver() {
        let fx = fixture(McpTrustTier::Trusted, ToolApproval::Once, false).await;
        assert!(
            fx.manager
                .call_tool_for_app(call("apps", "refresh", json!({})))
                .await
                .is_err()
        );
        assert!(fx.calls.lock().await.is_empty());
    }

    #[test]
    fn validate_checks_shape_and_size() {
        assert!(call("apps", "refresh", json!({})).validate().is_ok());
        assert!(call("", "refresh", json!({})).validate().is_err());
        assert!(call("apps", "", json!({})).validate().is_err());
        assert!(
            call("apps", &"t".repeat(300), json!({}))
                .validate()
                .is_err()
        );
        let big = "x".repeat(MAX_APP_CALL_ARGUMENTS_BYTES);
        assert!(
            call("apps", "refresh", json!({ "big": big }))
                .validate()
                .is_err()
        );
        let not_object: std::result::Result<AppToolCall, _> = serde_json::from_value(json!({
            "server": "apps", "tool": "refresh", "arguments": [1]
        }));
        assert!(not_object.is_err());
    }

    #[test]
    fn view_events_parse_and_clip() {
        let event: AppViewEvent = serde_json::from_value(json!({
            "server": "apps", "action": "open-link", "outcome": "rate-limited", "detail": "x".repeat(500)
        }))
        .unwrap();
        assert_eq!(event.action, AppViewAction::OpenLink);
        assert_eq!(event.outcome, AppViewOutcome::RateLimited);
        assert_eq!(event.action.as_str(), "open-link");
        assert_eq!(event.outcome.as_str(), "rate-limited");
        assert_eq!(
            clipped(event.detail.as_deref().unwrap()).len(),
            MAX_EVENT_FIELD
        );
        assert_eq!(clipped("é"), "é");
        event.record();
        let bad: std::result::Result<AppViewEvent, _> = serde_json::from_value(json!({
            "server": "apps", "action": "delete-everything", "outcome": "done"
        }));
        assert!(bad.is_err());
    }

    #[test]
    fn approval_tier_maps_every_tier() {
        for tier in McpTrustTier::ALL {
            let expected = if tier == McpTrustTier::Untrusted {
                McpTrustTier::Untrusted
            } else {
                McpTrustTier::Ask
            };
            assert_eq!(approval_tier(tier), expected);
        }
    }
}
