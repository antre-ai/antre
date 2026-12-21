use std::{
    path::PathBuf,
    sync::{Arc, Mutex, atomic::AtomicBool},
};

use {
    antre_channels::{ChannelPlugin, SavedAccounts, otp::OtpState},
    antre_config::TestDataDirRestore,
    matrix_sdk::{SessionMeta, SessionTokens, authentication::matrix::MatrixSession},
    serde_json::json,
    serial_test::serial,
    wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{header, method, path, path_regex},
    },
};

use {
    super::*,
    crate::{
        client::build_client,
        config::MatrixAccountConfig,
        oidc::restore_oidc_session,
        plugin::MatrixPlugin,
        state::{AccountState, AccountTasks},
    },
};

const LOGOUT: &str = "/_matrix/client/v3/logout";
const WHOAMI: &str = "/_matrix/client/v3/account/whoami";
/// No service listens on this port of the local machine.
const UNREACHABLE: &str = "http://127.0.0.1:1";

/// A plugin on its own data folder, with accounts that logged in in the past.
struct Setup {
    data_dir: tempfile::TempDir,
    _restore: TestDataDirRestore,
    plugin: MatrixPlugin,
}

impl Setup {
    fn new() -> Self {
        let data_dir = tempfile::tempdir().unwrap();
        Self {
            _restore: TestDataDirRestore::set(data_dir.path().to_path_buf()),
            data_dir,
            plugin: MatrixPlugin::new(),
        }
    }

    fn file(&self, name: &str) -> PathBuf {
        self.data_dir.path().join("matrix").join(name)
    }

    fn write(&self, name: &str) -> PathBuf {
        let file = self.file(name);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, b"secret").unwrap();
        file
    }

    async fn log_in(&self, account_id: &str, config: serde_json::Value) {
        let config: MatrixAccountConfig = serde_json::from_value(config).unwrap();
        let client = build_client(account_id, &config).await.unwrap();
        client
            .restore_session(MatrixSession {
                meta: SessionMeta {
                    user_id: "@bot:example.org".try_into().unwrap(),
                    device_id: "DEVICE".into(),
                },
                tokens: SessionTokens {
                    access_token: "token-of-the-session".into(),
                    refresh_token: None,
                },
            })
            .await
            .unwrap();
        self.insert(account_id, config, client, AccountTasks::default());
    }

    async fn remove(&mut self, account_id: &str) -> Vec<RemovalWarning> {
        self.remove_saved(account_id, SavedAccounts::default())
            .await
    }

    async fn remove_saved(
        &mut self,
        account_id: &str,
        saved: SavedAccounts,
    ) -> Vec<RemovalWarning> {
        self.plugin
            .remove_account(account_id, &saved)
            .await
            .unwrap()
    }

    /// An account restored from the OIDC session saved by a former login.
    async fn restore_oidc(&self, account_id: &str, homeserver: &str) -> (Client, AccountTasks) {
        let file = self.file(&format!("{account_id}-oidc-session.json"));
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        let session = json!({
            "client_id": "antre",
            "user_id": "@bot:example.org",
            "device_id": "DEVICE",
            "access_token": "first-access",
            "refresh_token": "first-refresh",
        });
        std::fs::write(&file, session.to_string()).unwrap();
        let config = json!({ "homeserver": homeserver, "auth_mode": "oidc" });
        let config: MatrixAccountConfig = serde_json::from_value(config).unwrap();
        let client = build_client(account_id, &config).await.unwrap();
        let tasks = AccountTasks::default();
        restore_oidc_session(&client, account_id, &tasks)
            .await
            .unwrap();
        self.insert(account_id, config, client.clone(), tasks.clone());
        (client, tasks)
    }

    fn insert(
        &self,
        account_id: &str,
        config: MatrixAccountConfig,
        client: Client,
        tasks: AccountTasks,
    ) {
        self.plugin.insert_account(AccountState {
            account_id: account_id.into(),
            config,
            client,
            message_log: None,
            event_sink: None,
            tasks,
            bot_user_id: "@bot:example.org".into(),
            ownership_startup_error: None,
            initial_sync_complete: AtomicBool::new(true),
            pending_identity_reset: Mutex::new(None),
            otp: Mutex::new(OtpState::new(300)),
            verification: Mutex::new(Default::default()),
            oidc_pending: Mutex::new(None),
        });
    }
}

fn with_password(homeserver: &str) -> serde_json::Value {
    json!({ "homeserver": homeserver, "user_id": "@bot:example.org", "password": "hunter2" })
}

async fn homeserver() -> MockServer {
    let server = MockServer::start().await;
    Mock::given(path("/_matrix/client/versions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "versions": ["v1.11"] })))
        .mount(&server)
        .await;
    server
}

/// Answer to the logout of the session, which must be asked `times` times.
async fn expect_logout(server: &MockServer, answer: ResponseTemplate, times: u64) {
    Mock::given(method("POST"))
        .and(path(LOGOUT))
        .and(header("authorization", "Bearer token-of-the-session"))
        .respond_with(answer)
        .expect(times)
        .mount(server)
        .await;
}

/// The service that gives the tokens of `server`, with its answer to the one request.
async fn expect_token(server: &MockServer, answer: ResponseTemplate) {
    let at = |path: &str| format!("{}{path}", server.uri());
    Mock::given(path_regex("/auth_metadata$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "issuer": at("/"),
            "authorization_endpoint": at("/authorize"),
            "token_endpoint": at("/token"),
            "revocation_endpoint": at("/revoke"),
            "registration_endpoint": at("/register"),
            "response_types_supported": ["code"],
            "response_modes_supported": ["query", "fragment"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
        })))
        .mount(server)
        .await;
    Mock::given(path("/token"))
        .respond_with(answer)
        .expect(1)
        .mount(server)
        .await;
}

fn code(warnings: &[RemovalWarning]) -> Vec<&'static str> {
    warnings.iter().map(RemovalWarning::code).collect()
}

#[tokio::test]
#[serial]
async fn logs_out_and_deletes_the_keys() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    expect_logout(
        &server,
        ResponseTemplate::new(200).set_body_json(json!({})),
        1,
    )
    .await;
    setup.log_in("main", with_password(&server.uri())).await;
    let other = setup.write("other/keys");
    assert!(setup.file("main/matrix-sdk-crypto.sqlite3").exists());

    assert_eq!(setup.remove("main").await, Vec::new());

    assert!(!setup.file("main").exists());
    assert!(other.exists());
    assert!(setup.plugin.account_ids().is_empty());
}

#[tokio::test]
#[serial]
async fn keys_are_deleted_even_when_the_homeserver_cannot_be_reached() {
    let mut setup = Setup::new();
    setup.log_in("main", with_password(UNREACHABLE)).await;

    let start = std::time::Instant::now();
    let warnings = setup.remove("main").await;

    assert!(start.elapsed() < SIGN_OUT_LIMIT + Duration::from_secs(1));
    assert_eq!(code(&warnings), ["sign_out_failed"]);
    assert!(!setup.file("main").exists());
    assert!(setup.plugin.account_ids().is_empty());
}

#[tokio::test]
#[serial]
async fn a_homeserver_that_does_not_answer_is_not_waited_for() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    let late = ResponseTemplate::new(200)
        .set_body_json(json!({}))
        .set_delay(Duration::from_secs(60));
    expect_logout(&server, late, 1).await;
    setup.log_in("main", with_password(&server.uri())).await;

    let warnings = setup.remove("main").await;

    assert_eq!(warnings, [sign_out_failed(
        "the homeserver cannot be reached"
    )]);
    assert!(!setup.file("main").exists());
}

#[tokio::test]
#[serial]
async fn a_session_that_is_already_over_is_not_a_problem() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    let unknown_token = ResponseTemplate::new(401)
        .set_body_json(json!({ "errcode": "M_UNKNOWN_TOKEN", "error": "Unknown token" }));
    expect_logout(&server, unknown_token, 1).await;
    setup.log_in("main", with_password(&server.uri())).await;

    assert_eq!(setup.remove("main").await, Vec::new());
    assert!(!setup.file("main").exists());
}

#[tokio::test]
#[serial]
async fn the_app_that_gave_its_access_token_stays_logged_in() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    expect_logout(&server, ResponseTemplate::new(200), 0).await;
    let config = json!({ "homeserver": server.uri(), "access_token": "token-of-the-session" });
    setup.log_in("main", config).await;

    let warnings = setup.remove("main").await;

    assert_eq!(code(&warnings), ["session_kept"]);
    assert!(!setup.file("main").exists());
}

/// The revocation itself needs a server with TLS, so the test stops before it.
#[tokio::test]
#[serial]
async fn an_oidc_login_is_refreshed_first_and_its_saved_session_is_deleted() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    Mock::given(path(WHOAMI))
        .respond_with(ResponseTemplate::new(500))
        .expect(1..)
        .mount(&server)
        .await;
    let config = json!({ "homeserver": server.uri(), "auth_mode": "oidc" });
    setup.log_in("main", config).await;
    let session = setup.write("main-oidc-session.json");
    let other_session = setup.write("other-oidc-session.json");

    let warnings = setup.remove("main").await;

    assert_eq!(code(&warnings), ["sign_out_failed"]);
    assert!(!setup.file("main").exists());
    assert!(!session.exists());
    assert!(other_session.exists());
}

/// The refresh token may be one that Antre failed to renew, with the session
/// still open.
#[tokio::test]
#[serial]
async fn a_login_that_can_no_longer_be_refreshed_is_reported() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    Mock::given(path(WHOAMI))
        .respond_with(
            ResponseTemplate::new(401)
                .set_body_json(json!({ "errcode": "M_UNKNOWN_TOKEN", "error": "Unknown token" })),
        )
        .mount(&server)
        .await;
    let refused = ResponseTemplate::new(400).set_body_json(json!({ "error": "invalid_grant" }));
    expect_token(&server, refused).await;
    setup.restore_oidc("main", &server.uri()).await;

    assert_eq!(code(&setup.remove("main").await), ["sign_out_failed"]);
    assert!(!setup.file("main-oidc-session.json").exists());
}

/// The account then has the session of a login that Antre refused itself.
#[tokio::test]
#[serial]
async fn the_session_of_a_login_refused_at_its_last_step_is_logged_out() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    Mock::given(path("/register"))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({ "client_id": "antre" })))
        .mount(&server)
        .await;
    Mock::given(path(WHOAMI))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({ "user_id": "@bot:example.org", "device_id": "DEVICE" })),
        )
        .mount(&server)
        .await;
    let tokens = json!({ "access_token": "a", "refresh_token": "r", "token_type": "Bearer" });
    expect_token(&server, ResponseTemplate::new(200).set_body_json(tokens)).await;
    setup.log_in("other", with_password(UNREACHABLE)).await;

    let config = json!({ "homeserver": server.uri(), "auth_mode": "oidc" });
    let redirect = "http://127.0.0.1:8080/callback";
    let mut state = String::new();
    for _attempt in 0..2 {
        let login = setup
            .plugin
            .oidc_start("main", config.clone(), redirect)
            .await
            .unwrap();
        state = login["state"].as_str().unwrap().into();
    }
    let refused = setup
        .plugin
        .oidc_complete(&state, &format!("{redirect}?code=c&state={state}"))
        .await;
    assert!(
        refused
            .unwrap_err()
            .to_string()
            .contains("already connected")
    );

    // The revocation needs a server with TLS: that it was tried is enough.
    assert_eq!(code(&setup.remove("main").await), ["sign_out_failed"]);
    assert!(!setup.file("main-oidc-session.json").exists());
}

/// The SDK completes a refresh even if nothing waits for it any more.
#[tokio::test]
#[serial]
async fn tokens_refreshed_after_a_stop_are_saved_and_after_a_removal_are_not() {
    for removed in [false, true] {
        let setup = Setup::new();
        let server = homeserver().await;
        let tokens = ResponseTemplate::new(200).set_body_json(json!({
            "access_token": "second-access",
            "refresh_token": "second-refresh",
            "token_type": "Bearer",
        }));
        expect_token(&server, tokens).await;
        let (client, tasks) = setup.restore_oidc("main", &server.uri()).await;
        let file = setup.file("main-oidc-session.json");

        if removed {
            tasks.stop_for_removal().await;
            std::fs::remove_file(&file).unwrap();
        } else {
            tasks.stop().await;
        }
        client.oauth().refresh_access_token().await.unwrap();

        let saved = std::fs::read_to_string(&file).unwrap_or_default();
        assert_eq!(saved.contains("second-refresh"), !removed);
        assert_eq!(file.exists(), !removed);
    }
}

#[tokio::test]
#[serial]
async fn strange_account_ids_only_lose_their_own_files() {
    let mut setup = Setup::new();
    let others = [setup.write("other/keys"), setup.write("../antre.db")];

    for (account_id, name) in [
        ("@bot:example.org", "bot-example-org"),
        ("../../antre.db", "antre-db"),
        ("..", "default"),
        ("", "default"),
        ("été 📱/../other", "t-------other"),
    ] {
        setup.write(&format!("{name}/keys"));
        setup.write(&format!("{name}-oidc-session.json"));

        let warnings = setup.remove(account_id).await;

        assert_eq!(code(&warnings), ["sign_out_failed"], "{account_id:?}");
        assert!(!setup.file(name).exists(), "{account_id:?}");
        assert!(
            !setup.file(&format!("{name}-oidc-session.json")).exists(),
            "{account_id:?}"
        );
        for other in &others {
            assert!(other.exists(), "{account_id:?}");
        }
    }
}

// `my bot` and `my-bot` share their files on every system; `My bot` only where
// the case of a name is ignored.
#[tokio::test]
#[serial]
async fn files_shared_with_a_running_account_are_kept() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    setup.log_in("my-bot", with_password(&server.uri())).await;

    let warnings = setup.remove("my bot").await;

    assert_eq!(code(&warnings), ["sign_out_failed", "files_kept"]);
    assert!(setup.file("my-bot/matrix-sdk-crypto.sqlite3").exists());
}

#[tokio::test]
#[serial]
async fn an_account_that_is_not_running_is_known_by_its_saved_settings() {
    let mut setup = Setup::new();
    let shared = setup.write("my-bot/keys");
    setup.write("main/keys");
    let token = json!({ "homeserver": UNREACHABLE, "access_token": "token-of-the-session" });

    let token = setup
        .remove_saved("main", SavedAccounts {
            removed: vec![token],
            ..Default::default()
        })
        .await;
    let same_files = setup
        .remove_saved("my bot", SavedAccounts {
            removed: vec![with_password(UNREACHABLE)],
            others: vec![("my-bot".into(), with_password(UNREACHABLE))],
        })
        .await;

    assert_eq!(code(&token), ["session_kept"]);
    assert!(!setup.file("main").exists());
    assert_eq!(code(&same_files), ["sign_out_failed", "files_kept"]);
    assert!(shared.exists());
}

/// Either of them can have opened the session, and only a token is not Antre's.
#[tokio::test]
#[serial]
async fn a_session_is_not_said_to_be_of_another_app_when_the_settings_disagree() {
    let token = json!({ "homeserver": UNREACHABLE, "access_token": "token-of-the-session" });
    for (removed, expected) in [
        (vec![token.clone(), token.clone()], "session_kept"),
        (
            vec![token.clone(), with_password(UNREACHABLE)],
            "sign_out_failed",
        ),
        (
            vec![with_password(UNREACHABLE), token.clone()],
            "sign_out_failed",
        ),
        (vec![token, serde_json::Value::Null], "sign_out_failed"),
    ] {
        let mut setup = Setup::new();
        setup.write("main/keys");

        let warnings = setup
            .remove_saved("main", SavedAccounts {
                removed,
                ..Default::default()
            })
            .await;

        assert_eq!(code(&warnings), [expected]);
    }
}

#[tokio::test]
#[serial]
async fn an_account_without_files_leaves_nothing_to_say() {
    let mut setup = Setup::new();

    assert_eq!(setup.remove("main").await, Vec::new());
}

/// A refreshed token is saved in the background: a save that is under way when
/// the account is removed must not bring the file back.
#[tokio::test]
#[serial]
async fn waits_for_the_background_work_before_the_deletion() {
    let mut setup = Setup::new();
    setup.log_in("main", with_password(UNREACHABLE)).await;
    let session = setup.file("main-oidc-session.json");
    let saved = Arc::new(AtomicBool::new(false));
    setup.plugin.account_tasks("main").unwrap().spawn(|cancel| {
        let (session, saved) = (session.clone(), Arc::clone(&saved));
        async move {
            cancel.cancelled().await;
            tokio::time::sleep(Duration::from_millis(50)).await;
            tokio::fs::write(session, b"secret").await.unwrap();
            saved.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    });

    setup.remove("main").await;

    assert!(saved.load(std::sync::atomic::Ordering::Relaxed));
    assert!(!session.exists());
}
