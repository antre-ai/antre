use {
    super::{push_crypto::tests::DeviceSecrets, *},
    antre_push_protocol::{
        ApnsEnvironment, DevicePlatform, DeviceRegistration, PushTransport, UnifiedPushRoute,
    },
    base64::engine::general_purpose::URL_SAFE_NO_PAD,
    std::sync::atomic::{AtomicUsize, Ordering},
    web_push::WebPushMessage,
    wiremock::{
        Mock, MockServer, Request, ResponseTemplate,
        matchers::{body_partial_json, header, method, path},
    },
};

#[derive(Default)]
struct CountingClient {
    sent: Arc<AtomicUsize>,
}

#[async_trait::async_trait]
impl WebPushClient for CountingClient {
    async fn send(&self, _message: WebPushMessage) -> std::result::Result<(), WebPushError> {
        self.sent.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

async fn service_at(
    dir: &std::path::Path,
    relay: Option<&MockServer>,
    sent: Arc<AtomicUsize>,
) -> Arc<PushService> {
    PushService::build(
        dir,
        Box::new(CountingClient { sent }),
        Duration::from_secs(2),
        Duration::from_secs(5),
        relay.map(|server| RelaySettings {
            url: server.uri(),
            registration_key: None,
        }),
    )
    .await
    .expect("push service")
}

async fn fresh_service(relay: Option<&MockServer>) -> (Arc<PushService>, tempfile::TempDir) {
    let dir = tempfile::tempdir().expect("tempdir");
    let service = service_at(dir.path(), relay, Arc::default()).await;
    (service, dir)
}

fn apns() -> PushTransport {
    PushTransport::Apns {
        token: "ab".repeat(32),
        environment: ApnsEnvironment::Production,
    }
}

fn fcm() -> PushTransport {
    PushTransport::Fcm {
        token: "fcm-token".into(),
    }
}

fn registration(device: &DeviceSecrets, transports: Vec<PushTransport>) -> DeviceRegistration {
    DeviceRegistration {
        id: "phone-1".into(),
        label: Some("Phone".into()),
        platform: DevicePlatform::Android,
        keys: device.keys.clone(),
        transports,
    }
}

async fn relay_server() -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/v1/daemons"))
        .respond_with(ResponseTemplate::new(201).set_body_json(serde_json::json!({
            "daemon_id": "daemon-1",
            "token": "v1.daemon-1.open.mac"
        })))
        .mount(&server)
        .await;
    server
}

async fn answer(server: &MockServer, kind: &str, status: u16, body: serde_json::Value) {
    Mock::given(method("POST"))
        .and(path("/v1/push"))
        .and(body_partial_json(
            serde_json::json!({ "target": { "kind": kind } }),
        ))
        .respond_with(ResponseTemplate::new(status).set_body_json(body))
        .mount(server)
        .await;
}

fn sent() -> serde_json::Value {
    serde_json::json!({ "status": "sent" })
}

fn code(code: &str) -> serde_json::Value {
    serde_json::json!({ "code": code })
}

async fn requests_to(server: &MockServer, route: &str) -> Vec<Request> {
    server
        .received_requests()
        .await
        .unwrap()
        .into_iter()
        .filter(|request| request.url.path() == route)
        .collect()
}

#[tokio::test]
async fn devices_register_update_persist_and_unregister() {
    let dir = tempfile::tempdir().unwrap();
    let service = service_at(dir.path(), None, Arc::default()).await;
    let device = DeviceSecrets::generate();

    let first = service
        .register_device(registration(&device, vec![fcm()]))
        .await
        .unwrap();
    let updated = service
        .register_device(registration(&device, vec![apns(), fcm()]))
        .await
        .unwrap();
    assert_eq!(updated.created_at, first.created_at);
    assert_eq!(service.list_devices().await.len(), 1);

    let reloaded = service_at(dir.path(), None, Arc::default()).await;
    let devices = reloaded.list_devices().await;
    assert_eq!(devices.len(), 1);
    assert_eq!(
        devices[0].registration.transports,
        vec![apns(), fcm()],
        "the new fallback order is persisted"
    );

    assert!(reloaded.remove_device("phone-1").await.unwrap());
    assert!(!reloaded.remove_device("phone-1").await.unwrap());
    assert!(reloaded.list_devices().await.is_empty());
}

#[tokio::test]
async fn registration_rejects_bad_keys_and_private_direct_endpoints() {
    let (service, _dir) = fresh_service(None).await;
    let device = DeviceSecrets::generate();

    let mut off_curve = registration(&device, vec![fcm()]);
    let mut point = vec![0x04];
    point.extend([0xff_u8; 64]);
    off_curve.keys.p256dh = URL_SAFE_NO_PAD.encode(point);
    assert!(service.register_device(off_curve).await.is_err());

    let private_direct = registration(&device, vec![PushTransport::UnifiedPush {
        endpoint: "https://127.0.0.1/up".into(),
        route: UnifiedPushRoute::Direct,
    }]);
    assert!(service.register_device(private_direct).await.is_err());

    let relayed = registration(&device, vec![PushTransport::UnifiedPush {
        endpoint: "https://ntfy.invalid/up".into(),
        route: UnifiedPushRoute::Relay,
    }]);
    service
        .register_device(relayed)
        .await
        .expect("relayed endpoints are checked by the relay, not resolved here");
}

#[tokio::test]
async fn falls_back_to_the_next_transport_and_encrypts_end_to_end() {
    let relay = relay_server().await;
    answer(&relay, "fcm", 502, code("upstream_unavailable")).await;
    answer(&relay, "apns", 200, sent()).await;
    let (service, _dir) = fresh_service(Some(&relay)).await;
    let device = DeviceSecrets::generate();
    service
        .register_device(registration(&device, vec![fcm(), apns()]))
        .await
        .unwrap();

    let payload = PushPayload::new("Antre", "Your build finished", None, Some("main".into()));
    let stats = service.send_to_all_with_stats(&payload).await.unwrap();
    assert_eq!(stats.targeted, 1);
    assert_eq!(stats.sent, 1);
    assert_eq!(stats.fallbacks, 1);

    let pushes = requests_to(&relay, "/v1/push").await;
    assert_eq!(pushes.len(), 2);
    let apns_push: RelayPushRequestBody = serde_json::from_slice(&pushes[1].body).unwrap();
    assert_eq!(apns_push.target["kind"], "apns");
    assert_eq!(
        apns_push.collapse_id.as_deref(),
        Some(
            push_crypto::collapse_id(&device.keys, "main")
                .unwrap()
                .as_str()
        )
    );
    assert!(
        !String::from_utf8_lossy(&pushes[1].body).contains("build finished"),
        "the relay must never see the text"
    );
    let plaintext = device.decrypt(&URL_SAFE_NO_PAD.decode(&apns_push.ciphertext).unwrap());
    let decrypted: serde_json::Value = serde_json::from_slice(&plaintext).unwrap();
    assert_eq!(decrypted["title"], "Antre");
    assert_eq!(decrypted["body"], "Your build finished");
    assert_eq!(decrypted["sessionKey"], "main");
    assert_eq!(
        pushes[1]
            .headers
            .get("authorization")
            .unwrap()
            .to_str()
            .unwrap(),
        "Bearer v1.daemon-1.open.mac"
    );
}

#[derive(serde::Deserialize)]
struct RelayPushRequestBody {
    target: serde_json::Value,
    ciphertext: String,
    collapse_id: Option<String>,
}

#[tokio::test]
async fn relay_token_is_registered_once_and_survives_restarts() {
    let relay = relay_server().await;
    answer(&relay, "apns", 200, sent()).await;
    let dir = tempfile::tempdir().unwrap();
    let service = service_at(dir.path(), Some(&relay), Arc::default()).await;
    let device = DeviceSecrets::generate();
    service
        .register_device(registration(&device, vec![apns()]))
        .await
        .unwrap();
    let payload = PushPayload::new("t", "b", None, None);
    service.send_to_all_with_stats(&payload).await.unwrap();
    service.send_to_all_with_stats(&payload).await.unwrap();

    let restarted = service_at(dir.path(), Some(&relay), Arc::default()).await;
    assert_eq!(
        restarted
            .send_to_all_with_stats(&payload)
            .await
            .unwrap()
            .sent,
        1
    );
    assert_eq!(requests_to(&relay, "/v1/daemons").await.len(), 1);
    assert_eq!(requests_to(&relay, "/v1/push").await.len(), 3);
}

#[tokio::test]
async fn refused_token_triggers_one_new_registration() {
    let relay = relay_server().await;
    Mock::given(path("/v1/push"))
        .respond_with(ResponseTemplate::new(401).set_body_json(code("unauthorized")))
        .up_to_n_times(1)
        .mount(&relay)
        .await;
    Mock::given(path("/v1/push"))
        .and(header("authorization", "Bearer v1.daemon-1.open.mac"))
        .respond_with(ResponseTemplate::new(200).set_body_json(sent()))
        .mount(&relay)
        .await;
    let (service, _dir) = fresh_service(Some(&relay)).await;
    let device = DeviceSecrets::generate();
    service
        .register_device(registration(&device, vec![apns()]))
        .await
        .unwrap();

    let stats = service
        .send_to_all_with_stats(&PushPayload::new("t", "b", None, None))
        .await
        .unwrap();
    assert_eq!(stats.sent, 1);
    assert_eq!(requests_to(&relay, "/v1/daemons").await.len(), 2);
}

#[tokio::test]
async fn dead_transports_are_dropped_and_dead_devices_removed() {
    let relay = relay_server().await;
    answer(&relay, "fcm", 410, code("target_gone")).await;
    answer(&relay, "apns", 200, sent()).await;
    let (service, _dir) = fresh_service(Some(&relay)).await;
    let device = DeviceSecrets::generate();
    service
        .register_device(registration(&device, vec![fcm(), apns()]))
        .await
        .unwrap();
    let payload = PushPayload::new("t", "b", None, None);
    let stats = service.send_to_all_with_stats(&payload).await.unwrap();
    assert_eq!((stats.sent, stats.expired), (1, 0));
    assert_eq!(
        service.list_devices().await[0].registration.transports,
        vec![apns()],
        "only the dead FCM token is dropped"
    );

    let gone_everywhere = relay_server().await;
    answer(&gone_everywhere, "fcm", 410, code("target_gone")).await;
    let (service, _dir) = fresh_service(Some(&gone_everywhere)).await;
    service
        .register_device(registration(&device, vec![fcm()]))
        .await
        .unwrap();
    let stats = service.send_to_all_with_stats(&payload).await.unwrap();
    assert_eq!((stats.sent, stats.failed, stats.expired), (0, 0, 1));
    assert!(service.list_devices().await.is_empty());
}

#[tokio::test]
async fn without_a_relay_relayed_transports_fail_but_the_device_is_kept() {
    let (service, _dir) = fresh_service(None).await;
    let device = DeviceSecrets::generate();
    service
        .register_device(registration(&device, vec![apns()]))
        .await
        .unwrap();
    let stats = service
        .send_to_all_with_stats(&PushPayload::new("t", "b", None, None))
        .await
        .unwrap();
    assert_eq!((stats.sent, stats.failed), (0, 1));
    assert_eq!(service.list_devices().await.len(), 1);
}

#[tokio::test]
async fn direct_transports_are_sent_by_the_daemon_itself() {
    let relay = relay_server().await;
    let dir = tempfile::tempdir().unwrap();
    let web_pushes = Arc::new(AtomicUsize::new(0));
    let service = service_at(dir.path(), Some(&relay), Arc::clone(&web_pushes)).await;
    let device = DeviceSecrets::generate();
    service
        .register_device(registration(&device, vec![
            PushTransport::UnifiedPush {
                endpoint: "https://8.8.8.8/up".into(),
                route: UnifiedPushRoute::Direct,
            },
            apns(),
        ]))
        .await
        .unwrap();
    let stats = service
        .send_to_all_with_stats(&PushPayload::new("t", "b", None, None))
        .await
        .unwrap();
    assert_eq!((stats.sent, stats.fallbacks), (1, 0));
    assert_eq!(web_pushes.load(Ordering::SeqCst), 1);
    assert!(relay.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn devices_watching_the_session_are_not_pushed() {
    let relay = relay_server().await;
    answer(&relay, "apns", 200, sent()).await;
    let (service, _dir) = fresh_service(Some(&relay)).await;
    let device = DeviceSecrets::generate();
    service
        .register_device(registration(&device, vec![apns()]))
        .await
        .unwrap();
    assert_eq!(
        service
            .record_device_presence("phone-1", "app", Some(1), Some("main".into()), true)
            .await,
        PresenceUpdateResult::Recorded
    );
    assert_eq!(
        service
            .record_device_presence("nope", "app", Some(1), None, true)
            .await,
        PresenceUpdateResult::UnknownEndpoint
    );

    let stats = service
        .send_to_all_with_stats(&PushPayload::new("t", "b", None, Some("main".into())))
        .await
        .unwrap();
    assert_eq!((stats.sent, stats.suppressed), (0, 1));
    let other = service
        .send_to_all_with_stats(&PushPayload::new("t", "b", None, Some("other".into())))
        .await
        .unwrap();
    assert_eq!(other.sent, 1);
}
