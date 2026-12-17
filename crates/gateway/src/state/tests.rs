#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    super::*,
    crate::{
        auth::{AuthMode, ResolvedAuth},
        services::GatewayServices,
    },
};

pub(crate) fn test_state() -> Arc<GatewayState> {
    GatewayState::new(
        ResolvedAuth {
            mode: AuthMode::Token,
            token: None,
            password: None,
        },
        GatewayServices::noop(),
    )
}

pub(crate) fn mock_client(conn_id: &str) -> (ConnectedClient, mpsc::Receiver<String>) {
    let (tx, rx) = mpsc::channel(512);
    let client = ConnectedClient {
        conn_id: conn_id.to_string(),
        connect_params: ConnectParams {
            min_protocol: 1,
            max_protocol: 1,
            client: antre_protocol::ClientInfo {
                id: "test".into(),
                display_name: None,
                version: "0.0.0".into(),
                platform: "test".into(),
                device_family: None,
                model_identifier: None,
                mode: "operator".into(),
                instance_id: None,
            },
            caps: None,
            commands: None,
            permissions: None,
            path_env: None,
            role: None,
            scopes: None,
            device: None,
            auth: None,
            locale: None,
            user_agent: None,
            timezone: None,
        },
        sender: tx,
        delivery_failures: Arc::new(std::sync::atomic::AtomicU64::new(0)),
        connected_at: Instant::now(),
        last_activity_ms: std::sync::atomic::AtomicU64::new(0),
        accept_language: None,
        remote_ip: None,
        auth_session_id: None,
        timezone: None,
        subscriptions: None,
        session_filter: None,
        payload_state_filter: None,
        joined_channels: HashSet::new(),
        negotiated_protocol: antre_protocol::PROTOCOL_VERSION,
    };
    (client, rx)
}

#[test]
fn connected_client_records_dropped_frames() {
    let (client, _rx) = mock_client("slow-client");
    for _ in 0..512 {
        assert!(client.send("frame"));
    }
    assert!(!client.send("overflow"));
    assert_eq!(client.delivery_failures.load(Ordering::Relaxed), 1);
}

#[tokio::test]
async fn default_channels_offered_include_matrix() {
    let state = test_state();
    let inner = state.inner.read().await;
    assert_eq!(inner.channels_offered, vec![
        "telegram".to_owned(),
        "whatsapp".to_owned(),
        "discord".to_owned(),
        "slack".to_owned(),
        "matrix".to_owned(),
    ]);
}

#[tokio::test]
async fn disconnect_all_clients_drains_state_and_notifies() {
    let state = test_state();

    let (c1, mut rx1) = mock_client("conn-1");
    let (c2, mut rx2) = mock_client("conn-2");
    state.register_client(c1).await;
    state.register_client(c2).await;

    // Set up some active_sessions / active_projects entries.
    {
        let mut registry = state.client_registry.write().await;
        registry
            .active_sessions
            .insert("conn-1".into(), "session-a".into());
        registry
            .active_projects
            .insert("conn-2".into(), "project-b".into());
    }

    assert_eq!(state.client_count().await, 2);

    state.disconnect_all_clients("test_reason").await;

    // All clients are removed.
    assert_eq!(state.client_count().await, 0);

    // active_sessions and active_projects are cleared.
    {
        let registry = state.client_registry.read().await;
        assert!(registry.active_sessions.is_empty());
        assert!(registry.active_projects.is_empty());
    }

    // Both receivers got the event frame before the channel closed.
    let msg1 = rx1.recv().await.expect("should receive event");
    let msg2 = rx2.recv().await.expect("should receive event");

    let frame1: serde_json::Value = serde_json::from_str(&msg1).unwrap();
    assert_eq!(frame1["event"], "auth.credentials_changed");
    assert_eq!(frame1["payload"]["reason"], "test_reason");

    let frame2: serde_json::Value = serde_json::from_str(&msg2).unwrap();
    assert_eq!(frame2["event"], "auth.credentials_changed");

    // Channels are closed (all senders dropped).
    assert!(rx1.recv().await.is_none());
    assert!(rx2.recv().await.is_none());
}

#[tokio::test]
async fn disconnect_all_clients_is_noop_when_empty() {
    let state = test_state();
    assert_eq!(state.client_count().await, 0);
    // Should not panic.
    state.disconnect_all_clients("noop").await;
    assert_eq!(state.client_count().await, 0);
}

#[tokio::test]
async fn disconnect_all_clients_resets_node_count() {
    use {
        crate::nodes::NodeSession,
        std::{collections::HashMap, time::Instant},
    };

    let state = test_state();

    // Register a node so the counter goes up.
    let node = NodeSession {
        node_id: "node-1".into(),
        conn_id: "conn-1".into(),
        display_name: None,
        platform: "macos".into(),
        version: "0.1.0".into(),
        capabilities: vec![],
        commands: vec![],
        permissions: HashMap::new(),
        path_env: None,
        remote_ip: None,
        connected_at: Instant::now(),
        mem_total: None,
        mem_available: None,
        cpu_count: None,
        cpu_usage: None,
        uptime_secs: None,
        services: vec![],
        last_telemetry: None,
        disk_total: None,
        disk_available: None,
        runtimes: vec![],
        providers: vec![],
    };
    state.inner.write().await.nodes.register(node);
    state.node_count.fetch_add(1, Ordering::Relaxed);

    assert_eq!(state.node_count.load(Ordering::Relaxed), 1);

    state.disconnect_all_clients("test").await;

    // node_count must be reset to 0 so has_connected_nodes() returns false.
    assert_eq!(state.node_count.load(Ordering::Relaxed), 0);
}

// ── Subscription tests ──────────────────────────────────────────────

#[test]
fn is_subscribed_to_none_is_wildcard() {
    let (mut client, _rx) = mock_client("c1");
    client.subscriptions = None;
    assert!(client.is_subscribed_to("chat"));
    assert!(client.is_subscribed_to("presence"));
    assert!(client.is_subscribed_to("anything"));
}

#[test]
fn is_subscribed_to_empty_set_blocks_all() {
    let (mut client, _rx) = mock_client("c1");
    client.subscriptions = Some(HashSet::new());
    assert!(!client.is_subscribed_to("chat"));
    assert!(!client.is_subscribed_to("presence"));
}

#[test]
fn is_subscribed_to_specific_events() {
    let (mut client, _rx) = mock_client("c1");
    let mut subs = HashSet::new();
    subs.insert("chat".to_string());
    subs.insert("presence".to_string());
    client.subscriptions = Some(subs);
    assert!(client.is_subscribed_to("chat"));
    assert!(client.is_subscribed_to("presence"));
    assert!(!client.is_subscribed_to("tick"));
}

#[test]
fn is_subscribed_to_wildcard_in_set() {
    let (mut client, _rx) = mock_client("c1");
    let mut subs = HashSet::new();
    subs.insert("*".to_string());
    client.subscriptions = Some(subs);
    assert!(client.is_subscribed_to("chat"));
    assert!(client.is_subscribed_to("anything"));
}

// ── Channel tests ───────────────────────────────────────────────────

#[test]
fn is_in_channel_empty() {
    let (client, _rx) = mock_client("c1");
    assert!(!client.is_in_channel("session:abc"));
}

#[test]
fn is_in_channel_after_join() {
    let (mut client, _rx) = mock_client("c1");
    client.joined_channels.insert("session:abc".to_string());
    assert!(client.is_in_channel("session:abc"));
    assert!(!client.is_in_channel("session:xyz"));
}

// ── Broadcast subscription filtering ────────────────────────────────

#[tokio::test]
async fn broadcast_skips_unsubscribed_clients() {
    let state = test_state();

    // Client 1: subscribed to "chat" only
    let (mut c1, mut rx1) = mock_client("conn-sub");
    c1.subscriptions = Some(["chat".to_string()].into());
    state.register_client(c1).await;

    // Client 2: wildcard (None)
    let (c2, mut rx2) = mock_client("conn-wild");
    state.register_client(c2).await;

    // Broadcast a "presence" event
    crate::broadcast::broadcast(
        &state,
        "presence",
        serde_json::json!({"type": "test"}),
        crate::broadcast::BroadcastOpts::default(),
    )
    .await;

    // Client 1 should NOT receive it (not subscribed to presence)
    assert!(rx1.try_recv().is_err());

    // Client 2 should receive it (wildcard)
    let msg = rx2.try_recv().expect("wildcard should receive");
    let frame: serde_json::Value = serde_json::from_str(&msg).unwrap();
    assert_eq!(frame["event"], "presence");
}

#[tokio::test]
async fn broadcast_skips_other_sessions_for_filtered_clients() {
    let state = test_state();
    let (mut client, mut rx) = mock_client("conn-session");
    client.subscriptions = Some(["chat".to_string()].into());
    client.session_filter = Some("acp:expected".to_string());
    client.payload_state_filter = Some(["delta".to_string()].into());
    state.register_client(client).await;

    crate::broadcast::broadcast(
        &state,
        "chat",
        serde_json::json!({"sessionKey": "acp:other", "state": "delta", "text": "secret"}),
        crate::broadcast::BroadcastOpts::default(),
    )
    .await;
    assert!(rx.try_recv().is_err());

    crate::broadcast::broadcast(
        &state,
        "chat",
        serde_json::json!({"sessionKey": "acp:expected", "state": "final", "text": "hello"}),
        crate::broadcast::BroadcastOpts::default(),
    )
    .await;
    assert!(rx.try_recv().is_err());

    crate::broadcast::broadcast(
        &state,
        "chat",
        serde_json::json!({"sessionKey": "acp:expected", "state": "delta", "text": "hello"}),
        crate::broadcast::BroadcastOpts::default(),
    )
    .await;
    assert!(rx.try_recv().is_ok());
}

#[tokio::test]
async fn broadcast_channel_filter_skips_non_members() {
    let state = test_state();

    // Client 1: in channel "session:abc"
    let (mut c1, mut rx1) = mock_client("conn-in");
    c1.joined_channels.insert("session:abc".to_string());
    state.register_client(c1).await;

    // Client 2: not in channel
    let (c2, mut rx2) = mock_client("conn-out");
    state.register_client(c2).await;

    // Broadcast scoped to channel
    crate::broadcast::broadcast(
        &state,
        "chat",
        serde_json::json!({"text": "hello"}),
        crate::broadcast::BroadcastOpts {
            channel: Some("session:abc".into()),
            ..Default::default()
        },
    )
    .await;

    // Client 1 should receive it
    let msg = rx1.try_recv().expect("channel member should receive");
    let frame: serde_json::Value = serde_json::from_str(&msg).unwrap();
    assert_eq!(frame["event"], "chat");
    assert_eq!(frame["channel"], "session:abc");

    // Client 2 should NOT receive it
    assert!(rx2.try_recv().is_err());
}
