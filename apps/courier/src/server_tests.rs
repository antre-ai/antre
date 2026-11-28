use {
    super::*,
    crate::{apns, fcm, token::RegistrationPolicy},
    axum::body::Body,
    base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    std::collections::HashSet,
    tower::ServiceExt,
    wiremock::{Mock, MockServer, ResponseTemplate, matchers::path_regex},
};

fn limits(per_minute: u32) -> Limits {
    let minute = Duration::from_secs(60);
    Limits {
        register_per_ip: RateLimiter::new(per_minute, minute, 100),
        push_per_daemon: RateLimiter::new(per_minute, minute, 100),
        push_per_ip: RateLimiter::new(1_000, minute, 100),
    }
}

struct Harness {
    app: Router,
    upstream: MockServer,
}

async fn harness(policy: RegistrationPolicy, per_minute: u32) -> Harness {
    let upstream = MockServer::start().await;
    fcm::tests::mount_token(&upstream).await;
    let http = reqwest::Client::new();
    let relay = Relay {
        tokens: TokenAuthority::new(vec![3; 32], policy, HashSet::new()).unwrap(),
        apns: Some(ApnsClient::new(apns::tests::config(&upstream.uri()), http.clone()).unwrap()),
        fcm: Some(FcmClient::new(fcm::tests::config(&upstream.uri()), http).unwrap()),
        unified_push: None,
        limits: limits(per_minute),
        trust_forwarded_for: false,
    };
    Harness {
        app: router(Arc::new(relay)),
        upstream,
    }
}

async fn call(
    app: &Router,
    uri: &str,
    token: Option<&str>,
    body: String,
) -> (StatusCode, HeaderMap, serde_json::Value) {
    let mut request = axum::http::Request::post(uri).header("content-type", "application/json");
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::from(body)).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let value = serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
    (status, headers, value)
}

async fn register(app: &Router) -> String {
    let (status, _, body) = call(app, REGISTER_PATH, None, String::new()).await;
    assert_eq!(status, StatusCode::CREATED);
    body["token"].as_str().unwrap().to_string()
}

fn push_body(target: serde_json::Value) -> String {
    serde_json::json!({
        "target": target,
        "ciphertext": URL_SAFE_NO_PAD.encode([5_u8; 150]),
        "ttl_secs": 600,
        "urgency": "high",
        "collapse_id": "abc"
    })
    .to_string()
}

fn apns_target() -> serde_json::Value {
    serde_json::json!({ "kind": "apns", "token": apns::tests::TOKEN })
}

#[tokio::test]
async fn health_answers() {
    let h = harness(RegistrationPolicy::Open, 10).await;
    let response = h
        .app
        .oneshot(
            axum::http::Request::get("/health")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn registered_daemon_pushes_through_apns_and_fcm() {
    let h = harness(RegistrationPolicy::Open, 10).await;
    Mock::given(path_regex("^/3/device/.*|.*messages:send$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({})))
        .expect(2)
        .mount(&h.upstream)
        .await;
    let token = register(&h.app).await;

    let (status, _, body) = call(&h.app, PUSH_PATH, Some(&token), push_body(apns_target())).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "sent");

    let fcm = serde_json::json!({ "kind": "fcm", "token": "fcm-token" });
    let (status, ..) = call(&h.app, PUSH_PATH, Some(&token), push_body(fcm)).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn pushes_need_a_valid_token() {
    let h = harness(RegistrationPolicy::Open, 10).await;
    for token in [None, Some("v1.x.open.AAAA"), Some("garbage")] {
        let (status, _, body) = call(&h.app, PUSH_PATH, token, push_body(apns_target())).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["code"], "unauthorized");
    }
    assert!(h.upstream.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn dead_targets_are_reported_as_gone() {
    let h = harness(RegistrationPolicy::Open, 10).await;
    Mock::given(path_regex("^/3/device/.*"))
        .respond_with(
            ResponseTemplate::new(410)
                .set_body_json(serde_json::json!({ "reason": "Unregistered" })),
        )
        .mount(&h.upstream)
        .await;
    let token = register(&h.app).await;
    let (status, _, body) = call(&h.app, PUSH_PATH, Some(&token), push_body(apns_target())).await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(body["code"], "target_gone");
}

#[tokio::test]
async fn unconfigured_transports_and_bad_requests_are_refused() {
    let h = harness(RegistrationPolicy::Open, 10).await;
    let token = register(&h.app).await;

    let unified =
        serde_json::json!({ "kind": "unified_push", "endpoint": "https://ntfy.example.org/up" });
    let (status, _, body) = call(&h.app, PUSH_PATH, Some(&token), push_body(unified)).await;
    assert_eq!(status, StatusCode::NOT_IMPLEMENTED);
    assert_eq!(body["code"], "transport_unavailable");

    let bad_token = serde_json::json!({ "kind": "apns", "token": "nothex" });
    let (status, _, body) = call(&h.app, PUSH_PATH, Some(&token), push_body(bad_token)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "invalid_request");

    let (status, ..) = call(&h.app, PUSH_PATH, Some(&token), "{".into()).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, ..) = call(
        &h.app,
        PUSH_PATH,
        Some(&token),
        "x".repeat(MAX_BODY_BYTES + 1),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn pushes_are_rate_limited_per_daemon() {
    let h = harness(RegistrationPolicy::Open, 2).await;
    Mock::given(path_regex("^/3/device/.*"))
        .respond_with(ResponseTemplate::new(200))
        .mount(&h.upstream)
        .await;
    let token = register(&h.app).await;
    for _ in 0..2 {
        let (status, ..) = call(&h.app, PUSH_PATH, Some(&token), push_body(apns_target())).await;
        assert_eq!(status, StatusCode::OK);
    }
    let (status, headers, body) =
        call(&h.app, PUSH_PATH, Some(&token), push_body(apns_target())).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["code"], "rate_limited");
    assert!(headers.contains_key(header::RETRY_AFTER));

    let other = register(&h.app).await;
    let (status, ..) = call(&h.app, PUSH_PATH, Some(&other), push_body(apns_target())).await;
    assert_eq!(status, StatusCode::OK, "another daemon has its own budget");
}

#[tokio::test]
async fn registration_is_rate_limited_and_can_require_a_key() {
    let h = harness(RegistrationPolicy::Open, 1).await;
    register(&h.app).await;
    let (status, ..) = call(&h.app, REGISTER_PATH, None, String::new()).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);

    let gated = harness(RegistrationPolicy::from_keys(["invite-1"]), 10).await;
    let (status, _, body) = call(&gated.app, REGISTER_PATH, None, "{}".into()).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "forbidden");
    let (status, _, body) = call(
        &gated.app,
        REGISTER_PATH,
        None,
        r#"{"registration_key":"invite-1"}"#.into(),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(body["daemon_id"].is_string());
}

#[tokio::test]
async fn forwarded_for_is_only_trusted_when_configured() {
    let relay = |trust| Relay {
        tokens: TokenAuthority::new(vec![3; 32], RegistrationPolicy::Open, HashSet::new()).unwrap(),
        apns: None,
        fcm: None,
        unified_push: None,
        limits: limits(1),
        trust_forwarded_for: trust,
    };
    let send = |app: Router, ip: &'static str| async move {
        app.oneshot(
            axum::http::Request::post(REGISTER_PATH)
                .header("x-forwarded-for", format!("198.51.100.9, {ip}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
        .status()
    };

    let trusted = router(Arc::new(relay(true)));
    assert_eq!(
        send(trusted.clone(), "203.0.113.1").await,
        StatusCode::CREATED
    );
    assert_eq!(
        send(trusted.clone(), "203.0.113.2").await,
        StatusCode::CREATED
    );
    assert_eq!(
        send(trusted, "203.0.113.2").await,
        StatusCode::TOO_MANY_REQUESTS
    );

    let untrusted = router(Arc::new(relay(false)));
    assert_eq!(
        send(untrusted.clone(), "203.0.113.1").await,
        StatusCode::CREATED
    );
    assert_eq!(
        send(untrusted, "203.0.113.2").await,
        StatusCode::TOO_MANY_REQUESTS,
        "spoofed headers must not buy a fresh budget"
    );
}
