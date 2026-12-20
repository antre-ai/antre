//! `/api/auth/pairing/*` and `/api/auth/devices`: sign a device in with a
//! short code in either direction, then list and revoke it.

use super::*;

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap()
}

struct Daemon {
    addr: SocketAddr,
    store: Arc<CredentialStore>,
    owner_key: String,
}

impl Daemon {
    async fn start() -> Self {
        let (addr, store) = start_auth_server().await;
        set_initial_test_password(&store).await;
        let (_id, owner_key) = store
            .create_api_key("owner", Some(&["operator.admin".into()]))
            .await
            .unwrap();
        Self {
            addr,
            store,
            owner_key,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.addr)
    }

    async fn owner_post(&self, path: &str, body: serde_json::Value) -> reqwest::Response {
        http()
            .post(self.url(path))
            .bearer_auth(&self.owner_key)
            .json(&body)
            .send()
            .await
            .unwrap()
    }

    async fn owner_get(&self, path: &str) -> serde_json::Value {
        let response = http()
            .get(self.url(path))
            .bearer_auth(&self.owner_key)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200, "{path}");
        response.json().await.unwrap()
    }

    async fn anonymous_post(&self, path: &str, body: serde_json::Value) -> reqwest::Response {
        http()
            .post(self.url(path))
            .json(&body)
            .send()
            .await
            .unwrap()
    }

    /// Follow a redeem path; returns the session token from the cookie.
    async fn redeem(&self, redeem_path: &str) -> String {
        let response = http().get(self.url(redeem_path)).send().await.unwrap();
        assert_eq!(response.status(), 303);
        let cookie = response.headers()["set-cookie"]
            .to_str()
            .unwrap()
            .to_owned();
        cookie
            .split(';')
            .next()
            .and_then(|pair| pair.split_once('='))
            .map(|(_, value)| value.to_owned())
            .unwrap()
    }
}

#[tokio::test]
async fn a_new_device_redeems_the_code_a_signed_in_device_shows() {
    let daemon = Daemon::start().await;
    let offer: serde_json::Value = daemon
        .owner_post(
            "/api/auth/pairing/offers",
            serde_json::json!({ "base_url": "https://antre.example.com" }),
        )
        .await
        .json()
        .await
        .unwrap();
    let code = offer["code"].as_str().unwrap().to_owned();
    assert_eq!(code.len(), 9);
    assert_eq!(
        offer["link"],
        format!("https://antre.example.com/login?pair={code}")
    );
    assert!(offer["qr_svg"].as_str().unwrap().contains("<svg"));

    let redeemed = daemon
        .anonymous_post(
            "/api/auth/pairing/redeem",
            serde_json::json!({
                "code": code.to_lowercase(),
                "device_name": "Test phone",
                "device_kind": "mobile",
            }),
        )
        .await;
    assert_eq!(redeemed.status(), 200);
    let body: serde_json::Value = redeemed.json().await.unwrap();
    let token = daemon.redeem(body["redeem_path"].as_str().unwrap()).await;
    assert!(daemon.store.validate_session(&token).await.unwrap());

    let status = daemon
        .owner_get(&format!(
            "/api/auth/pairing/offers/{}",
            offer["id"].as_str().unwrap()
        ))
        .await;
    assert_eq!(status["status"], "used");
    assert_eq!(status["device"]["name"], "Test phone");

    let devices = daemon.owner_get("/api/auth/devices").await;
    let device = devices["devices"]
        .as_array()
        .unwrap()
        .iter()
        .find(|device| device["device_name"] == "Test phone")
        .cloned()
        .unwrap();
    assert_eq!(device["device_kind"], "mobile");
    assert!(
        device.get("token").is_none(),
        "tokens never leave the daemon"
    );

    let again = daemon
        .anonymous_post(
            "/api/auth/pairing/redeem",
            serde_json::json!({ "code": code, "device_name": "Thief", "device_kind": "browser" }),
        )
        .await;
    assert_eq!(again.status(), 401, "codes are single-use");
}

#[tokio::test]
async fn a_signed_in_device_approves_the_code_a_new_device_shows() {
    let daemon = Daemon::start().await;
    let request: serde_json::Value = daemon
        .anonymous_post(
            "/api/auth/pairing/requests",
            serde_json::json!({ "device_name": "Shell", "device_kind": "desktop" }),
        )
        .await
        .json()
        .await
        .unwrap();
    let code = request["code"].as_str().unwrap().to_owned();
    let poll = serde_json::json!({ "poll_token": request["poll_token"] });
    assert!(request.get("link").is_none(), "no base_url, no QR link");

    let pending: serde_json::Value = daemon
        .anonymous_post("/api/auth/pairing/requests/poll", poll.clone())
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(pending["status"], "pending");

    let details: serde_json::Value = daemon
        .owner_post(
            "/api/auth/pairing/requests/inspect",
            serde_json::json!({ "code": code }),
        )
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(details["device"]["name"], "Shell");
    assert_eq!(details["device"]["kind"], "desktop");

    let approved = daemon
        .owner_post(
            "/api/auth/pairing/requests/approve",
            serde_json::json!({ "code": code }),
        )
        .await;
    assert_eq!(approved.status(), 200);

    let done: serde_json::Value = daemon
        .anonymous_post("/api/auth/pairing/requests/poll", poll.clone())
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(done["status"], "approved");
    let token = daemon.redeem(done["redeem_path"].as_str().unwrap()).await;
    assert!(daemon.store.validate_session(&token).await.unwrap());

    let gone: serde_json::Value = daemon
        .anonymous_post("/api/auth/pairing/requests/poll", poll)
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(gone["status"], "gone", "the approval is handed out once");
}

#[tokio::test]
async fn a_denied_device_gets_no_session() {
    let daemon = Daemon::start().await;
    let request: serde_json::Value = daemon
        .anonymous_post(
            "/api/auth/pairing/requests",
            serde_json::json!({ "device_name": "Stranger", "device_kind": "browser" }),
        )
        .await
        .json()
        .await
        .unwrap();
    let denied = daemon
        .owner_post(
            "/api/auth/pairing/requests/deny",
            serde_json::json!({ "code": request["code"] }),
        )
        .await;
    assert_eq!(denied.status(), 200);
    let poll: serde_json::Value = daemon
        .anonymous_post(
            "/api/auth/pairing/requests/poll",
            serde_json::json!({ "poll_token": request["poll_token"] }),
        )
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(poll["status"], "denied");
    assert!(poll.get("redeem_path").is_none());
}

#[tokio::test]
async fn anonymous_clients_cannot_show_or_approve_codes() {
    let daemon = Daemon::start().await;
    let offer = daemon
        .anonymous_post("/api/auth/pairing/offers", serde_json::json!({}))
        .await;
    assert_eq!(offer.status(), 401);
    let approve = daemon
        .anonymous_post(
            "/api/auth/pairing/requests/approve",
            serde_json::json!({ "code": "ABCD-EF01" }),
        )
        .await;
    assert_eq!(approve.status(), 401);
    let devices = http()
        .get(daemon.url("/api/auth/devices"))
        .send()
        .await
        .unwrap();
    assert_eq!(devices.status(), 401);
}

#[tokio::test]
async fn read_only_keys_cannot_pair_devices() {
    let daemon = Daemon::start().await;
    let scopes = vec!["operator.read".to_owned()];
    let (_id, key) = daemon
        .store
        .create_api_key("reader", Some(&scopes))
        .await
        .unwrap();
    let response = http()
        .post(daemon.url("/api/auth/pairing/offers"))
        .bearer_auth(key)
        .json(&serde_json::json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 403);
}

#[tokio::test]
async fn wrong_codes_are_refused() {
    let daemon = Daemon::start().await;
    let response = daemon
        .anonymous_post(
            "/api/auth/pairing/redeem",
            serde_json::json!({ "code": "ZZZZ-ZZZZ", "device_name": "X", "device_kind": "browser" }),
        )
        .await;
    assert_eq!(response.status(), 401);
    let body: serde_json::Value = response.json().await.unwrap();
    assert_eq!(body["code"], "PAIRING_CODE_INVALID");
}

#[tokio::test]
async fn pairing_waits_for_a_password() {
    let (addr, _store) = start_auth_server().await;
    let response = http()
        .post(format!("http://{addr}/api/auth/pairing/requests"))
        .json(&serde_json::json!({ "device_name": "Early", "device_kind": "browser" }))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 409);
}

#[tokio::test]
async fn signing_a_device_out_ends_its_session() {
    let daemon = Daemon::start().await;
    let token = daemon
        .store
        .create_device_session(Some(
            &auth::DeviceLabel::new("Lost phone", auth::DeviceKind::Mobile).unwrap(),
        ))
        .await
        .unwrap();

    let as_device = http()
        .get(daemon.url("/api/auth/devices"))
        .header("Cookie", format!("antre_session={token}"))
        .send()
        .await
        .unwrap();
    assert_eq!(as_device.status(), 200);
    let listed: serde_json::Value = as_device.json().await.unwrap();
    let device = listed["devices"][0].clone();
    assert_eq!(device["current"], true);
    let id = device["id"].as_str().unwrap().to_owned();

    let revoked = http()
        .delete(daemon.url(&format!("/api/auth/devices/{id}")))
        .bearer_auth(&daemon.owner_key)
        .send()
        .await
        .unwrap();
    assert_eq!(revoked.status(), 200);
    assert!(!daemon.store.validate_session(&token).await.unwrap());

    let missing = http()
        .delete(daemon.url(&format!("/api/auth/devices/{id}")))
        .bearer_auth(&daemon.owner_key)
        .send()
        .await
        .unwrap();
    assert_eq!(missing.status(), 404);
}
