#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::atomic::{AtomicUsize, Ordering};

use {
    super::*,
    crate::{
        client::McpClientState,
        host::{McpHost, ServerPolicy, ServerRequestDispatcher},
        incoming::IncomingDispatcher,
        protocol::Root,
        types::ToolsCallResult,
    },
};

/// Client that counts `roots/list_changed` and answers every call with "ok".
struct CountingClient {
    roots_notified: Arc<AtomicUsize>,
}

#[async_trait]
impl McpClientTrait for CountingClient {
    fn server_name(&self) -> &str {
        "srv"
    }

    fn state(&self) -> McpClientState {
        McpClientState::Ready
    }

    fn tools(&self) -> &[McpToolDef] {
        &[]
    }

    async fn list_tools(&mut self) -> Result<&[McpToolDef]> {
        Ok(&[])
    }

    async fn call_tool(
        &self,
        _name: &str,
        _arguments: serde_json::Value,
    ) -> Result<ToolsCallResult> {
        Ok(ToolsCallResult {
            content: vec![ToolContent::Text { text: "ok".into() }],
            is_error: false,
        })
    }

    async fn is_alive(&self) -> bool {
        true
    }

    async fn shutdown(&mut self) {}

    async fn notify_roots_changed(&self) -> Result<()> {
        self.roots_notified.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

/// Session "a" and "a2" work in project A, "b" in project B; others have none.
struct ProjectHost;

#[async_trait]
impl McpHost for ProjectHost {
    async fn session_roots(&self, session_key: &str) -> Vec<Root> {
        let (directory, label) = match session_key {
            "a" | "a2" => ("/projects/a", "A"),
            "b" => ("/projects/b", "B"),
            _ => return Vec::new(),
        };
        Root::from_path(std::path::Path::new(directory), Some(label.into()))
            .into_iter()
            .collect()
    }
}

struct AllowAll;

#[async_trait]
impl crate::host::McpToolApprover for AllowAll {
    async fn approve(&self, _request: ToolApprovalRequest) -> Result<ToolApproval> {
        Ok(ToolApproval::Once)
    }
}

fn bridge(trust: TrustTier) -> (McpToolBridge, HostContext, Arc<AtomicUsize>) {
    let notified = Arc::new(AtomicUsize::new(0));
    let client: Arc<RwLock<dyn McpClientTrait>> = Arc::new(RwLock::new(CountingClient {
        roots_notified: Arc::clone(&notified),
    }));
    let host = HostContext::default();
    host.host.set(Arc::new(ProjectHost));
    host.approver.set(Arc::new(AllowAll));
    let tool = McpToolDef {
        name: "read".into(),
        input_schema: serde_json::json!({"type": "object"}),
        ..Default::default()
    };
    let bridge = McpToolBridge::new("srv", &tool, client)
        .with_trust(trust)
        .with_host(host.clone());
    (bridge, host, notified)
}

async fn call(bridge: &McpToolBridge, session: &str) {
    bridge
        .execute(serde_json::json!({ "_session_key": session }))
        .await
        .unwrap();
}

fn uris(host: &HostContext) -> Vec<String> {
    host.roots
        .get("srv")
        .into_iter()
        .map(|root| root.uri)
        .collect()
}

#[tokio::test]
async fn roots_follow_the_calling_session_project() {
    let (bridge, host, notified) = bridge(TrustTier::Trusted);

    call(&bridge, "a").await;
    assert_eq!(notified.load(Ordering::SeqCst), 1);
    assert_eq!(uris(&host), vec!["file:///projects/a/".to_string()]);

    call(&bridge, "a2").await;
    assert_eq!(
        notified.load(Ordering::SeqCst),
        1,
        "same project, no notification"
    );

    call(&bridge, "b").await;
    assert_eq!(notified.load(Ordering::SeqCst), 2);
    assert_eq!(uris(&host), vec!["file:///projects/b/".to_string()]);

    call(&bridge, "no-project").await;
    assert_eq!(notified.load(Ordering::SeqCst), 3);
    assert!(uris(&host).is_empty());
}

#[tokio::test]
async fn untrusted_servers_get_no_roots_and_no_notifications() {
    let (bridge, host, notified) = bridge(TrustTier::Untrusted);
    call(&bridge, "a").await;
    assert_eq!(notified.load(Ordering::SeqCst), 0);
    assert!(uris(&host).is_empty());
}

#[tokio::test]
async fn roots_list_answers_with_the_active_call_project_only() {
    let host = HostContext::default();
    host.host.set(Arc::new(ProjectHost));
    let trusted = ServerRequestDispatcher::new(
        "srv",
        ServerPolicy {
            trust: TrustTier::Trusted,
            ..Default::default()
        },
        host.clone(),
    );

    let outside = trusted.on_request("roots/list", None).await.unwrap();
    assert_eq!(outside["roots"], serde_json::json!([]));

    let _call = host.contexts.enter("srv", CallContext {
        session_key: Some("b".into()),
    });
    let inside = trusted.on_request("roots/list", None).await.unwrap();
    assert_eq!(inside["roots"][0]["uri"], "file:///projects/b/");
    assert_eq!(inside["roots"].as_array().unwrap().len(), 1);

    let untrusted = ServerRequestDispatcher::new(
        "srv",
        ServerPolicy {
            trust: TrustTier::Untrusted,
            ..Default::default()
        },
        host,
    );
    let hidden = untrusted.on_request("roots/list", None).await.unwrap();
    assert_eq!(hidden["roots"], serde_json::json!([]));
}
