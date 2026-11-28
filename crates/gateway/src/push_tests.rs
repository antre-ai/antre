use {
    super::*,
    std::sync::{
        Mutex as StdMutex,
        atomic::{AtomicUsize, Ordering},
    },
    web_push::WebPushMessage,
};

#[derive(Default)]
struct MockClientState {
    active: AtomicUsize,
    max_active: AtomicUsize,
    sent: AtomicUsize,
    endpoints: StdMutex<Vec<String>>,
}

struct MockClient {
    state: Arc<MockClientState>,
    delay: Duration,
}

struct ActiveSend(Arc<MockClientState>);

impl Drop for ActiveSend {
    fn drop(&mut self) {
        self.0.active.fetch_sub(1, Ordering::SeqCst);
    }
}

#[async_trait::async_trait]
impl WebPushClient for MockClient {
    async fn send(&self, message: WebPushMessage) -> std::result::Result<(), WebPushError> {
        let active = self.state.active.fetch_add(1, Ordering::SeqCst) + 1;
        self.state.max_active.fetch_max(active, Ordering::SeqCst);
        let _active = ActiveSend(Arc::clone(&self.state));
        if let Ok(mut endpoints) = self.state.endpoints.lock() {
            endpoints.push(message.endpoint.to_string());
        }
        if message.endpoint.path() == "/hang" {
            std::future::pending::<()>().await;
        }
        tokio::time::sleep(self.delay).await;
        self.state.sent.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

fn subscription(endpoint: &str) -> PushSubscription {
    let signing_key = SigningKey::random(&mut OsRng);
    let public_key = PublicKey::from(signing_key.verifying_key());
    PushSubscription {
        endpoint: endpoint.to_string(),
        p256dh: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(public_key.to_sec1_bytes()),
        auth: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode([7_u8; AUTH_SECRET_LEN]),
        user_agent: None,
        ip_address: None,
        created_at: Utc::now(),
    }
}

/// The `TempDir` guard is returned alongside the service — dropping it
/// would delete the directory the store writes into.
async fn service() -> (Arc<PushService>, tempfile::TempDir) {
    let dir = tempfile::tempdir().expect("tempdir");
    let service = PushService::new(dir.path()).await.expect("push service");
    (service, dir)
}

async fn mock_service(
    send_timeout: Duration,
    delay: Duration,
) -> (Arc<PushService>, Arc<MockClientState>, tempfile::TempDir) {
    mock_service_with_timeouts(send_timeout, Duration::from_secs(1), delay).await
}

async fn mock_service_with_timeouts(
    send_timeout: Duration,
    fanout_timeout: Duration,
    delay: Duration,
) -> (Arc<PushService>, Arc<MockClientState>, tempfile::TempDir) {
    let dir = tempfile::tempdir().expect("tempdir");
    let state = Arc::new(MockClientState::default());
    let client = Box::new(MockClient {
        state: Arc::clone(&state),
        delay,
    });
    let service = PushService::new_with_client(dir.path(), client, send_timeout, fanout_timeout)
        .await
        .expect("push service");
    (service, state, dir)
}

#[test]
fn presence_matches_only_the_watched_session() {
    let presence = Presence {
        session_key: Some("main".to_string()),
        visible: true,
        reported_at: Instant::now(),
        sequence: Some(1),
    };
    assert!(presence.is_watching("main"));
    assert!(!presence.is_watching("other"));
}

#[test]
fn hidden_device_is_never_watching() {
    let presence = Presence {
        session_key: Some("main".to_string()),
        visible: false,
        reported_at: Instant::now(),
        sequence: Some(1),
    };
    assert!(!presence.is_watching("main"));
}

#[test]
fn stale_presence_stops_suppressing_notifications() {
    let presence = Presence {
        session_key: Some("main".to_string()),
        visible: true,
        reported_at: Instant::now() - PRESENCE_TTL - Duration::from_secs(1),
        sequence: Some(1),
    };
    assert!(
        !presence.is_watching("main"),
        "a client that stopped reporting must not suppress push forever"
    );
}

#[test]
fn topic_is_stable_per_session_and_within_header_limits() {
    let a = PushPayload::new("t", "b", None, Some("telegram:bot:chat".to_string()));
    let b = PushPayload::new("t2", "b2", None, Some("telegram:bot:chat".to_string()));
    assert_eq!(a.topic(), b.topic(), "same session must collapse");

    let long = PushPayload::new("t", "b", None, Some("x".repeat(200)));
    let topic = long.topic().expect("topic");
    assert!(topic.len() <= 32, "topic header is capped at 32 chars");
}

#[test]
fn topic_is_absent_without_a_session() {
    assert!(PushPayload::new("t", "b", None, None).topic().is_none());
}

#[test]
fn topics_differ_for_session_keys_sharing_a_long_prefix() {
    // Encoding the key directly and truncating to the header's 32-character
    // limit made any two keys agreeing on their first ~24 bytes collapse
    // onto one topic, so one chat's pending notification would supersede
    // another's. Nested and channel-scoped keys share prefixes routinely.
    let a = PushPayload::new(
        "t",
        "b",
        None,
        Some("telegram:bot123456789:chat-aaaa".into()),
    );
    let b = PushPayload::new(
        "t",
        "b",
        None,
        Some("telegram:bot123456789:chat-bbbb".into()),
    );
    assert_ne!(a.topic(), b.topic());

    let long_a = PushPayload::new("t", "b", None, Some(format!("{}-a", "x".repeat(200))));
    let long_b = PushPayload::new("t", "b", None, Some(format!("{}-b", "x".repeat(200))));
    assert_ne!(
        long_a.topic(),
        long_b.topic(),
        "keys must stay distinct however long they get"
    );
}

#[test]
fn payload_serializes_with_client_field_names() {
    let payload = PushPayload::new(
        "Title",
        "Body",
        Some("/chats/main".into()),
        Some("main".into()),
    )
    .with_order(42);
    let value = serde_json::to_value(&payload).expect("serialize");
    assert_eq!(value["title"], "Title");
    assert_eq!(value["sessionKey"], "main");
    assert_eq!(value["order"], 42);
    assert!(value["notificationId"].is_string());
    assert!(value["timestamp"].is_string());
}

#[test]
fn each_payload_gets_a_distinct_notification_id() {
    let a = PushPayload::new("t", "b", None, None);
    let b = PushPayload::new("t", "b", None, None);
    assert_ne!(a.notification_id, b.notification_id);
    assert_eq!(a.order, None);
    assert_eq!(b.with_order(9).order, Some(9));
}

#[tokio::test]
async fn subscription_validation_accepts_browser_shaped_data() {
    assert!(
        PushService::validate_subscription(&subscription("https://8.8.8.8/push"))
            .await
            .is_ok()
    );
}

#[tokio::test]
async fn subscription_validation_rejects_unsafe_endpoints() {
    for endpoint in [
        "http://8.8.8.8/push",
        "https://user:secret@8.8.8.8/push",
        "https://127.0.0.1/push",
        "https://10.0.0.1/push",
        "https://169.254.169.254/push",
        "https://100.64.0.1/push",
        "https://[::1]/push",
        "https://[fe80::1]/push",
        "https://localhost/push",
    ] {
        assert!(
            PushService::validate_subscription(&subscription(endpoint))
                .await
                .is_err(),
            "unsafe endpoint was accepted: {endpoint}"
        );
    }
}

#[tokio::test]
async fn subscription_validation_rejects_malformed_keys_and_oversized_fields() {
    let mut malformed_p256dh = subscription("https://8.8.8.8/push");
    malformed_p256dh.p256dh = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode([1_u8; 64]);
    assert!(
        PushService::validate_subscription(&malformed_p256dh)
            .await
            .is_err()
    );

    let mut malformed_auth = subscription("https://8.8.8.8/push");
    malformed_auth.auth = "not base64!".to_string();
    assert!(
        PushService::validate_subscription(&malformed_auth)
            .await
            .is_err()
    );

    let mut oversized = subscription("https://8.8.8.8/push");
    oversized.user_agent = Some("x".repeat(MAX_USER_AGENT_LEN + 1));
    assert!(
        PushService::validate_subscription(&oversized)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn invalid_rotation_is_atomic() {
    let (service, _dir) = service().await;
    let old = "https://8.8.8.8/old";
    let new = "https://8.8.8.8/new";
    service
        .add_subscription(subscription(old), None)
        .await
        .expect("add old");

    let mut invalid_new = subscription(new);
    invalid_new.auth = "bad".to_string();
    let error = service
        .add_subscription(invalid_new, Some("not a URL"))
        .await
        .expect_err("invalid new subscription");
    assert!(
        error.to_string().contains("auth"),
        "the new subscription must be validated before replaces: {error}"
    );
    assert_eq!(
        service
            .list_subscriptions()
            .await
            .into_iter()
            .map(|sub| sub.endpoint)
            .collect::<Vec<_>>(),
        vec![old.to_string()]
    );

    assert!(
        service
            .add_subscription(subscription(new), Some("not a URL"))
            .await
            .is_err()
    );
    service
        .add_subscription(subscription(new), Some("https://127.0.0.1/old"))
        .await
        .expect("an old deletion key does not need to resolve publicly");
    assert_eq!(service.subscription_count().await, 2);
    service.remove_subscription(new).await.expect("remove new");
    assert_eq!(service.subscription_count().await, 1);
    assert_eq!(service.list_subscriptions().await[0].endpoint, old);
}

#[tokio::test]
async fn subscription_count_is_capped_but_replacement_is_allowed_at_the_cap() {
    let (service, _dir) = service().await;
    let subscriptions = (0..MAX_SUBSCRIPTIONS)
        .map(|index| subscription(&format!("https://8.8.8.8/{index}")))
        .collect();
    service.store.write().await.subscriptions = subscriptions;

    let error = service
        .add_subscription(subscription("https://8.8.8.8/overflow"), None)
        .await
        .expect_err("subscription cap");
    assert!(
        matches!(
            error.downcast_ref::<PushSubscriptionValidationError>(),
            Some(PushSubscriptionValidationError::LimitReached)
        ),
        "unexpected error: {error}"
    );

    service
        .add_subscription(
            subscription("https://8.8.8.8/replacement"),
            Some("https://8.8.8.8/0"),
        )
        .await
        .expect("replacement at cap");
    assert_eq!(service.subscription_count().await, MAX_SUBSCRIPTIONS);
}

#[tokio::test]
async fn presence_is_rejected_for_unknown_endpoints() {
    let (service, _dir) = service().await;
    assert_eq!(
        service
            .record_presence("https://8.8.8.8/unknown", "client-a", Some(1), None, true,)
            .await,
        PresenceUpdateResult::UnknownEndpoint,
        "an unknown endpoint must not be able to grow the presence map"
    );
    assert!(service.presence.read().await.is_empty());
}

#[tokio::test]
async fn presence_is_recorded_for_known_endpoints() {
    let (service, _dir) = service().await;
    let endpoint = "https://8.8.8.8/abc";
    service
        .add_subscription(subscription(endpoint), None)
        .await
        .expect("add subscription");

    assert_eq!(
        service
            .record_presence(
                endpoint,
                "client-a",
                Some(1),
                Some("main".to_string()),
                true,
            )
            .await,
        PresenceUpdateResult::Recorded,
    );
    assert_eq!(service.endpoints_watching("main").await, vec![endpoint]);
    assert!(service.endpoints_watching("other").await.is_empty());
}

#[tokio::test]
async fn presence_aggregates_clients_and_rejects_stale_updates() {
    let (service, _dir) = service().await;
    let endpoint = "https://8.8.8.8/presence";
    service
        .add_subscription(subscription(endpoint), None)
        .await
        .expect("add subscription");

    assert_eq!(
        service
            .record_presence(endpoint, "tab-a", Some(10), Some("main".to_string()), true,)
            .await,
        PresenceUpdateResult::Recorded
    );
    assert_eq!(
        service
            .record_presence(endpoint, "tab-b", Some(1), Some("other".to_string()), true,)
            .await,
        PresenceUpdateResult::Recorded
    );
    assert_eq!(service.endpoints_watching("main").await, vec![endpoint]);
    assert_eq!(service.endpoints_watching("other").await, vec![endpoint]);

    assert_eq!(
        service
            .record_presence(endpoint, "tab-a", Some(9), None, false)
            .await,
        PresenceUpdateResult::Stale
    );
    assert_eq!(
        service.endpoints_watching("main").await,
        vec![endpoint],
        "a stale hidden report must not overwrite newer focused state"
    );

    assert_eq!(
        service
            .record_presence(endpoint, "tab-a", Some(11), None, false)
            .await,
        PresenceUpdateResult::Recorded
    );
    assert!(service.endpoints_watching("main").await.is_empty());
    assert_eq!(
        service.endpoints_watching("other").await,
        vec![endpoint],
        "another focused tab must continue suppressing its session"
    );
}

#[tokio::test]
async fn stale_presence_leases_are_pruned() {
    let (service, _dir) = service().await;
    let endpoint = "https://8.8.8.8/stale";
    service
        .add_subscription(subscription(endpoint), None)
        .await
        .expect("add subscription");
    service
        .record_presence(endpoint, "tab-a", Some(1), Some("main".to_string()), true)
        .await;
    service
        .presence
        .write()
        .await
        .get_mut(endpoint)
        .and_then(|clients| clients.get_mut("tab-a"))
        .expect("presence lease")
        .reported_at = Instant::now() - PRESENCE_TTL - Duration::from_secs(1);

    assert!(service.endpoints_watching("main").await.is_empty());
    assert!(service.presence.read().await.is_empty());
}

#[tokio::test]
async fn resubscribing_retires_the_replaced_endpoint() {
    let (service, _dir) = service().await;
    let old = "https://8.8.8.8/old";
    let new = "https://8.8.8.8/new";

    service
        .add_subscription(subscription(old), None)
        .await
        .expect("add old");
    service
        .record_presence(old, "client-a", Some(1), Some("main".to_string()), true)
        .await;

    service
        .add_subscription(subscription(new), Some(old))
        .await
        .expect("add new");

    let endpoints: Vec<String> = service
        .list_subscriptions()
        .await
        .into_iter()
        .map(|s| s.endpoint)
        .collect();
    assert_eq!(endpoints, vec![new.to_string()]);
    assert!(
        service.presence.read().await.get(old).is_none(),
        "presence for the rotated endpoint must not linger"
    );
}

#[tokio::test]
async fn send_skips_devices_watching_the_session() {
    let (service, _dir) = service().await;
    let watching = "https://8.8.8.8/watching";
    service
        .add_subscription(subscription(watching), None)
        .await
        .expect("add subscription");
    service
        .record_presence(
            watching,
            "client-a",
            Some(1),
            Some("main".to_string()),
            true,
        )
        .await;

    // The only subscriber is watching, so nothing is dispatched and no
    // network call is attempted.
    let payload = PushPayload::new("t", "b", None, Some("main".to_string()));
    assert_eq!(service.send_to_all(&payload).await.expect("send"), 0);
}

// The counts below tell a hung endpoint from a healthy one by whether its
// send crosses `send_timeout`, and the mock's delay only sits 6x inside
// that deadline. On the real clock a loaded machine can close that gap and
// bill a healthy endpoint as timed out. A paused clock only moves when the
// runtime is idle, so the delay stays well inside the timeout however long
// the test really takes, while the hung endpoint still never completes.
#[tokio::test(start_paused = true)]
async fn fanout_is_bounded_and_times_out_a_hung_endpoint() {
    let (service, client, _dir) =
        mock_service(Duration::from_millis(30), Duration::from_millis(5)).await;
    for index in 0..12 {
        let path = if index == 0 {
            "hang".to_string()
        } else {
            format!("device-{index}")
        };
        service
            .add_subscription(subscription(&format!("https://8.8.8.8/{path}")), None)
            .await
            .expect("add subscription");
    }

    let payload = PushPayload::new("title", "body", None, None);
    let stats = service
        .send_to_all_with_stats(&payload)
        .await
        .expect("fanout completes");

    assert_eq!(stats.targeted, 12);
    assert_eq!(stats.sent, 11);
    assert_eq!(stats.timed_out, 1);
    assert_eq!(stats.failed, 0);
    assert_eq!(client.sent.load(Ordering::SeqCst), 11);
    assert!(
        client.max_active.load(Ordering::SeqCst) <= FANOUT_CONCURRENCY,
        "fanout exceeded its concurrency bound"
    );
    assert_eq!(client.active.load(Ordering::SeqCst), 0);
}
