use {super::*, antre_agents::provider_error::ProviderError};

#[test]
fn a_credential_without_a_known_shape_is_hidden_once_sent() {
    let key = "Plain.Words/And+Signs=";
    assert_eq!(redact(&format!("bad {key}!")), format!("bad {key}!"));
    remember_key(key);
    remember_key("ollama");
    // Longer than the key it starts with.
    remember_key("Plain.Words/And+Signs=More");
    assert_eq!(redact(&format!("bad {key}!")), "bad [REDACTED]!");
    assert_eq!(redact("bad Plain.Words/And+Signs=More!"), "bad [REDACTED]!");
    assert_eq!(redact("ollama is down"), "ollama is down");
}

#[test]
fn only_the_last_tokens_of_a_login_are_kept() {
    for round in 'a'..='j' {
        remember_token("redact-login", &format!("renewed-token-{round}"));
    }
    assert_eq!(redact("renewed-token-j"), REDACTED);
    assert_eq!(redact("renewed-token-a"), "renewed-token-a");
}

#[test]
fn key_shapes_are_hidden() {
    for (text, clean) in [
        (
            "Incorrect API key provided: sk-proj-ab12****yz. See docs.",
            "Incorrect API key provided: [REDACTED] See docs.",
        ),
        ("token gho_16C7e42F292c6912E7", "token [REDACTED]"),
        (
            "Authorization: Bearer abc123def456",
            "Authorization: Bearer [REDACTED]",
        ),
        (
            r#"{"x-api-key":"a1b2c3","n":1}"#,
            r#"{"x-api-key":"[REDACTED]","n":1}"#,
        ),
        (
            r#"{\"api_key\": \"a1b2c3\"}"#,
            r#"{\"api_key\": \"[REDACTED]\"}"#,
        ),
        (
            "error sending request for url (https://api.test/v1/models?alt=sse&key=abcdef)",
            "error sending request for url (https://api.test/v1/models?alt=sse&key=[REDACTED])",
        ),
        (
            "https://me:pass@proxy.test/v1",
            "https://[REDACTED]@proxy.test/v1",
        ),
        ("tid=1a;exp=2;sku=x:mac", "[REDACTED]"),
        ("eyJhbGciOiJI.eyJzdWIi.sig-nature", "[REDACTED]"),
    ] {
        assert_eq!(redact(text), clean);
    }
}

#[test]
fn ordinary_messages_are_left_alone() {
    for text in [
        "invalid x-api-key",
        "missing bearer authentication in header",
        "API key: required",
        "max_tokens: 64000 > 32000, which is the maximum for claude-sonnet-4-5-20250929",
        "Rate limit reached for gpt-5.5: try again in 1.2s (retry_after_ms=1200)",
        "You exceeded your 5-hour quota, resets at 2026-12-18T22:00:00Z",
        "https://api.test/v1/models?limit=20",
    ] {
        assert_eq!(redact(text), text);
    }
}

#[tokio::test]
async fn errors_keep_their_type() {
    let error = reqwest::Client::new()
        .get("http://127.0.0.1:1/v1?key=abcdef")
        .send()
        .await
        .unwrap_err();
    assert!(error.to_string().contains("abcdef"));
    let clean = redact_error(error.into());
    assert!(!format!("{clean:#} {clean:?}").contains("abcdef"));
    assert!(clean.downcast_ref::<reqwest::Error>().unwrap().is_connect());

    let failure = ProviderFailure::new(ProviderError::Auth, "p", "bad sk-12345678");
    let clean = redact_error(anyhow::Error::new(failure).context("sk-12345678 failed"));
    assert!(!format!("{clean:#} {clean:?}").contains("sk-1"));
    assert_eq!(
        ProviderFailure::find(&clean).unwrap().error,
        ProviderError::Auth
    );

    let clean = redact_error(anyhow::anyhow!("bad sk-12345678").context("outer"));
    assert_eq!(format!("{clean:#}"), "outer: bad [REDACTED]");
}

#[test]
fn only_failed_events_are_cleaned() {
    let raw = |value| match redact_event(StreamEvent::ProviderRaw(value)) {
        StreamEvent::ProviderRaw(raw) => raw.to_string(),
        event => panic!("{event:?}"),
    };
    let failed = raw(serde_json::json!({ "error": { "message": "bad sk-12345678" } }));
    assert!(!failed.contains("sk-1"));
    let answer = raw(serde_json::json!({ "delta": "a key starts like sk-12345678" }));
    assert!(answer.contains("sk-12345678"));
}
