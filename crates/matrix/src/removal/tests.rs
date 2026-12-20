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
        matchers::{header, method, path},
    },
};

use {
    super::*,
    crate::{
        client::build_client,
        config::MatrixAccountConfig,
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

#[tokio::test]
#[serial]
async fn files_shared_with_a_running_account_are_kept() {
    let mut setup = Setup::new();
    let server = homeserver().await;
    setup.log_in("my-bot", with_password(&server.uri())).await;

    let warnings = setup.remove("My bot").await;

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
            removed: Some(token),
            ..Default::default()
        })
        .await;
    let same_files = setup
        .remove_saved("My bot", SavedAccounts {
            removed: Some(with_password(UNREACHABLE)),
            others: vec![("my-bot".into(), with_password(UNREACHABLE))],
        })
        .await;

    assert_eq!(code(&token), ["session_kept"]);
    assert!(!setup.file("main").exists());
    assert_eq!(code(&same_files), ["sign_out_failed", "files_kept"]);
    assert!(shared.exists());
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
