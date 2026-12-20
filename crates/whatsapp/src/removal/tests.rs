use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};

use {
    antre_channels::{ChannelEvent, ChannelEventSink, ChannelPlugin, SavedAccounts},
    wacore::{
        store::{Device, traits::DeviceStore},
        types::events::{ConnectFailureReason, Event, LoggedOut},
    },
};

use {
    super::*,
    crate::{handlers::handle_event, plugin::WhatsAppPlugin, sled_store::SledStore},
};

enum Answer {
    Unlinked,
    Refused,
    Never,
    LoggedOutByThePhone,
}

struct FakeDevice {
    linked: AtomicBool,
    answer: Answer,
    asked: AtomicBool,
}

impl FakeDevice {
    fn linked_and(answer: Answer) -> Self {
        Self {
            linked: AtomicBool::new(true),
            answer,
            asked: AtomicBool::new(false),
        }
    }
}

#[async_trait]
impl LinkedDevice for FakeDevice {
    fn is_linked(&self) -> bool {
        self.linked.load(Ordering::Relaxed)
    }

    async fn unlink(&self) -> Result<(), String> {
        self.asked.store(true, Ordering::Relaxed);
        match self.answer {
            Answer::Unlinked => Ok(()),
            Answer::Refused => Err("not allowed".into()),
            Answer::Never => std::future::pending().await,
            Answer::LoggedOutByThePhone => {
                self.linked.store(false, Ordering::Relaxed);
                Err("connection closed".into())
            },
        }
    }
}

#[tokio::test]
async fn unlinks_the_device() {
    let device = FakeDevice::linked_and(Answer::Unlinked);

    assert_eq!(sign_out(&device).await, None);
    assert!(device.asked.load(Ordering::Relaxed));
}

#[tokio::test]
async fn a_device_that_was_never_linked_is_left_alone() {
    let device = FakeDevice::linked_and(Answer::Refused);
    device.linked.store(false, Ordering::Relaxed);

    assert_eq!(sign_out(&device).await, None);
    assert!(!device.asked.load(Ordering::Relaxed));
}

#[tokio::test]
async fn reports_why_the_device_is_still_linked() {
    let warning = sign_out(&FakeDevice::linked_and(Answer::Refused)).await;

    assert_eq!(warning, Some(sign_out_failed("not allowed")));
    assert!(warning.unwrap().to_string().contains("Linked devices"));
}

#[tokio::test(start_paused = true)]
async fn gives_up_before_the_web_ui_does() {
    let start = tokio::time::Instant::now();

    let warning = sign_out(&FakeDevice::linked_and(Answer::Never)).await;

    assert_eq!(warning, Some(sign_out_failed(unreachable_reason())));
    assert_eq!(start.elapsed(), SIGN_OUT_LIMIT);
}

#[tokio::test]
async fn an_unlink_from_the_phone_in_the_meantime_is_enough() {
    let device = FakeDevice::linked_and(Answer::LoggedOutByThePhone);

    assert_eq!(sign_out(&device).await, None);
}

/// A plugin on its own data folder. Its clients are offline, see [`crate::offline`].
struct Setup {
    data_dir: tempfile::TempDir,
    plugin: WhatsAppPlugin,
}

impl Setup {
    fn new() -> Self {
        let data_dir = tempfile::tempdir().unwrap();
        let plugin = WhatsAppPlugin::new(data_dir.path().to_path_buf());
        Self { data_dir, plugin }
    }

    fn folder(&self, account_id: &str) -> PathBuf {
        self.data_dir.path().join("whatsapp").join(account_id)
    }

    /// Keys of an account that scanned the QR code in the past.
    async fn pair(&self, folder: &Path) {
        let store = SledStore::open(folder).unwrap();
        let mut device = Device::new();
        device.pn = Some("33612345678@s.whatsapp.net".parse().unwrap());
        store.save(&device).await.unwrap();
        store.close().await.unwrap();
    }

    async fn start(&mut self, account_id: &str, config: Value) {
        self.plugin.start_account(account_id, config).await.unwrap();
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
}

fn chosen_by_the_owner(folder: &Path) -> RemovalWarning {
    RemovalWarning::files_kept(folder, "this folder was chosen with store_path")
}

fn no_settings() -> Value {
    serde_json::json!({})
}

#[tokio::test]
async fn removing_an_account_that_was_not_paired_deletes_its_folder() {
    let mut setup = Setup::new();
    setup.start("main", no_settings()).await;
    setup.start("other", no_settings()).await;
    assert!(setup.folder("main").exists());

    assert_eq!(setup.remove("main").await, Vec::new());

    assert!(!setup.folder("main").exists());
    assert!(setup.folder("other").exists());
    assert_eq!(setup.plugin.account_ids(), ["other"]);
}

#[tokio::test]
async fn keys_are_deleted_even_when_whatsapp_cannot_be_reached() {
    let mut setup = Setup::new();
    let folder = setup.folder("main");
    setup.pair(&folder).await;
    setup.start("main", no_settings()).await;

    let warnings = setup.remove("main").await;

    assert_eq!(warnings, [sign_out_failed(unreachable_reason())]);
    assert!(!folder.exists());
}

#[tokio::test]
async fn a_removed_account_id_can_be_used_again_at_once() {
    let mut setup = Setup::new();
    let folder = setup.folder("main");
    setup.pair(&folder).await;
    setup.start("main", no_settings()).await;
    setup.remove("main").await;

    setup.start("main", no_settings()).await;

    assert_eq!(
        setup.remove("main").await,
        Vec::new(),
        "the new account is not paired"
    );
    assert!(!folder.exists());
}

#[tokio::test]
async fn a_stopped_account_keeps_its_keys_and_can_start_again() {
    let mut setup = Setup::new();
    let folder = setup.folder("main");
    setup.pair(&folder).await;
    setup.start("main", no_settings()).await;

    setup.plugin.stop_account("main").await.unwrap();
    setup.start("main", no_settings()).await;
    setup.plugin.stop_account("main").await.unwrap();

    let device = SledStore::open(&folder).unwrap().load().await.unwrap();
    assert!(device.unwrap().pn.is_some());
}

/// The client of an account that waits for its QR code outlives its stop, and
/// keeps the store with it.
#[tokio::test]
async fn an_account_that_was_not_paired_can_stop_and_start_again() {
    let mut setup = Setup::new();
    setup.start("main", no_settings()).await;

    setup.plugin.stop_account("main").await.unwrap();
    setup.start("main", no_settings()).await;

    assert_eq!(setup.plugin.account_ids(), ["main"]);
}

#[tokio::test]
async fn strange_account_ids_only_lose_their_own_folder() {
    for account_id in ["mon été 📱", "..hidden", "a:b*?", "team/main", "%2e%2e"] {
        let mut setup = Setup::new();
        setup.start(account_id, no_settings()).await;
        setup.start("other", no_settings()).await;
        assert!(setup.folder(account_id).exists(), "{account_id:?}");

        assert_eq!(setup.remove(account_id).await, Vec::new(), "{account_id:?}");

        assert!(!setup.folder(account_id).exists(), "{account_id:?}");
        assert!(setup.folder("other").exists(), "{account_id:?}");
    }
}

#[tokio::test]
async fn an_account_id_never_leaves_the_folder_of_whatsapp() {
    let mut setup = Setup::new();
    let matrix_keys = setup.data_dir.path().join("matrix/main/keys");
    std::fs::create_dir_all(&matrix_keys).unwrap();
    std::fs::create_dir_all(setup.folder("other")).unwrap();

    for account_id in ["../matrix/main", "..", ".", "", "other/../../matrix"] {
        let started = setup.plugin.start_account(account_id, no_settings()).await;
        assert!(started.is_err(), "{account_id:?}");

        let warnings = setup.remove(account_id).await;
        assert!(
            matches!(warnings.as_slice(), [RemovalWarning::FilesKept { .. }]),
            "{account_id:?}: {warnings:?}"
        );
    }
    assert!(matrix_keys.exists());
    assert!(setup.folder("other").exists());
}

#[tokio::test]
async fn removing_an_account_spares_the_one_kept_inside_its_folder() {
    let mut setup = Setup::new();
    std::fs::create_dir_all(setup.folder("team")).unwrap();
    setup.start("team/main", no_settings()).await;

    let warnings = setup.remove("team").await;

    assert_eq!(warnings, [
        sign_out_failed("the channel was not running"),
        RemovalWarning::files_kept(setup.folder("team"), "another account uses this folder"),
    ]);
    assert!(setup.folder("team/main").exists());
}

#[tokio::test]
async fn removing_an_account_spares_one_that_could_not_start() {
    let mut setup = Setup::new();
    setup.pair(&setup.folder("team/main")).await;
    let saved = |settings| SavedAccounts {
        others: vec![("team/main".into(), settings)],
        ..Default::default()
    };

    for settings in [no_settings(), serde_json::json!({ "dm_policy": 3 })] {
        let warnings = setup.remove_saved("team", saved(settings)).await;

        assert_eq!(
            warnings.last(),
            Some(&RemovalWarning::files_kept(
                setup.folder("team"),
                "another account uses this folder",
            ))
        );
    }
    assert!(setup.folder("team/main").exists());
}

/// Another setting can be what keeps the account from starting.
#[tokio::test]
async fn the_chosen_folder_of_an_account_with_a_bad_setting_is_spared() {
    let mut setup = Setup::new();
    let chosen = setup.folder("team/phone");
    setup.pair(&chosen).await;

    let warnings = setup
        .remove_saved("team", SavedAccounts {
            others: vec![(
                "phone".into(),
                serde_json::json!({ "dm_policy": 3, "store_path": chosen }),
            )],
            ..Default::default()
        })
        .await;

    assert_eq!(
        warnings.last(),
        Some(&RemovalWarning::files_kept(
            setup.folder("team"),
            "another account uses this folder",
        ))
    );
    assert!(chosen.exists());
}

#[tokio::test]
async fn no_keys_are_deleted_while_the_folder_of_another_account_is_unknown() {
    for settings in [Value::Null, serde_json::json!({ "store_path": 3 })] {
        let mut setup = Setup::new();
        let saved = SavedAccounts {
            others: vec![("phone".into(), settings)],
            ..Default::default()
        };

        assert_eq!(setup.remove_saved("team", saved.clone()).await, []);

        setup.pair(&setup.folder("team")).await;
        let warnings = setup.remove_saved("team", saved).await;

        assert_eq!(
            warnings.last(),
            Some(&RemovalWarning::files_kept(
                setup.folder("team"),
                "the settings of the account phone are damaged, \
                 so its keys could be in this folder",
            ))
        );
        assert!(setup.folder("team").exists());
    }
}

/// Its folder is known, whatever is saved.
#[tokio::test]
async fn damaged_settings_do_not_matter_for_an_account_that_runs() {
    let mut setup = Setup::new();
    setup.start("phone", no_settings()).await;
    setup.start("team", no_settings()).await;

    let warnings = setup
        .remove_saved("team", SavedAccounts {
            others: vec![("phone".into(), Value::Null)],
            ..Default::default()
        })
        .await;

    assert_eq!(warnings, []);
    assert!(!setup.folder("team").exists());
    assert!(setup.folder("phone").exists());
}

#[tokio::test]
async fn an_account_with_two_settings_can_have_its_keys_in_either_folder() {
    for used_first in [true, false] {
        let mut setup = Setup::new();
        let elsewhere = tempfile::tempdir().unwrap();
        let used = elsewhere.path().join("used");
        setup.pair(&used).await;
        let mut removed = vec![
            serde_json::json!({ "store_path": used }),
            serde_json::json!({ "store_path": elsewhere.path().join("never-used") }),
        ];
        if !used_first {
            removed.reverse();
        }

        let warnings = setup
            .remove_saved("main", SavedAccounts {
                removed,
                ..Default::default()
            })
            .await;

        assert_eq!(warnings, [
            sign_out_failed("the channel was not running"),
            chosen_by_the_owner(&used),
        ]);
    }
}

#[tokio::test]
async fn keys_that_damaged_settings_hide_are_not_forgotten() {
    let mut setup = Setup::new();

    let warnings = setup
        .remove_saved("main", SavedAccounts {
            removed: vec![Value::Null],
            ..Default::default()
        })
        .await;

    assert_eq!(warnings, [sign_out_failed(
        "the settings of the channel are damaged"
    )]);
}

#[tokio::test]
async fn a_chosen_folder_beside_the_default_one_is_reported_when_both_are_kept() {
    let mut setup = Setup::new();
    setup.pair(&setup.folder("main")).await;
    setup.pair(&setup.folder("keys")).await;
    let beside = setup.folder("main").join("..").join("keys");

    let warnings = setup
        .remove_saved("main", SavedAccounts {
            removed: vec![serde_json::json!({ "store_path": beside })],
            others: vec![("phone".into(), Value::Null)],
        })
        .await;

    assert_eq!(warnings.len(), 3);
    assert_eq!(warnings[1], chosen_by_the_owner(&beside));
    assert!(setup.folder("keys").exists());
}

#[tokio::test]
async fn a_folder_chosen_by_the_owner_is_kept_and_reported() {
    let mut setup = Setup::new();
    let elsewhere = tempfile::tempdir().unwrap();
    let chosen = elsewhere.path().join("keys");
    let settings = serde_json::json!({ "store_path": chosen });
    setup.start("main", settings).await;

    let warnings = setup.remove("main").await;

    assert_eq!(warnings, [chosen_by_the_owner(&chosen)]);
    assert!(SledStore::open(&chosen).is_ok());
}

#[tokio::test]
async fn a_chosen_folder_is_reported_for_an_account_that_is_not_running() {
    let mut setup = Setup::new();
    let elsewhere = tempfile::tempdir().unwrap();
    let chosen = elsewhere.path().join("keys");
    setup.pair(&chosen).await;

    let warnings = setup
        .remove_saved("main", SavedAccounts {
            removed: vec![serde_json::json!({ "store_path": chosen })],
            ..Default::default()
        })
        .await;

    assert_eq!(warnings, [
        sign_out_failed("the channel was not running"),
        chosen_by_the_owner(&chosen),
    ]);
    assert!(chosen.exists());
}

/// The store stays open on its folder until the account starts again.
#[tokio::test]
async fn the_folder_is_the_one_in_use_and_not_the_one_of_the_new_settings() {
    let mut setup = Setup::new();
    let elsewhere = tempfile::tempdir().unwrap();
    let (used, edited) = (
        elsewhere.path().join("used"),
        elsewhere.path().join("edited"),
    );
    setup
        .start("main", serde_json::json!({ "store_path": used }))
        .await;

    for settings in [no_settings(), serde_json::json!({ "store_path": edited })] {
        setup
            .plugin
            .update_account_config("main", settings)
            .await
            .unwrap();
    }

    assert_eq!(setup.remove("main").await, [chosen_by_the_owner(&used)]);
}

#[tokio::test]
async fn a_chosen_folder_that_only_looks_like_the_default_one_is_reported() {
    let mut setup = Setup::new();
    let beside = setup.folder("main").join("../keys");
    let other_case = setup.folder("Other");

    for (account_id, chosen) in [("main", beside), ("other", other_case)] {
        setup
            .start(account_id, serde_json::json!({ "store_path": chosen }))
            .await;
        let is_the_default_one = setup.folder(account_id).exists() && account_id == "other";

        let warnings = setup.remove(account_id).await;

        if is_the_default_one {
            assert_eq!(warnings, Vec::new());
            assert!(!chosen.exists());
        } else {
            assert_eq!(warnings, [chosen_by_the_owner(&chosen)]);
        }
    }
    assert!(setup.folder("keys").exists());
}

#[tokio::test]
async fn a_store_path_that_is_the_default_folder_changes_nothing() {
    let mut setup = Setup::new();
    let settings = serde_json::json!({ "store_path": setup.folder("main") });
    setup.start("main", settings).await;

    assert_eq!(setup.remove("main").await, Vec::new());
    assert!(!setup.folder("main").exists());
}

#[tokio::test]
async fn keys_of_an_account_that_is_not_running_are_deleted_too() {
    let mut setup = Setup::new();
    let folder = setup.folder("main");
    setup.pair(&folder).await;

    let warnings = setup.remove("main").await;

    assert_eq!(warnings, [sign_out_failed("the channel was not running")]);
    assert!(!folder.exists());
    assert_eq!(setup.remove("main").await, Vec::new());
}

#[cfg(unix)]
#[tokio::test]
async fn keys_behind_a_symbolic_link_are_not_followed() {
    let mut setup = Setup::new();
    let elsewhere = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(setup.folder("")).unwrap();
    std::os::unix::fs::symlink(elsewhere.path(), setup.folder("main")).unwrap();
    setup.start("main", no_settings()).await;

    let warnings = setup.remove("main").await;

    assert!(
        matches!(warnings.as_slice(), [RemovalWarning::FilesKept { path, .. }] if path == elsewhere.path()),
        "{warnings:?}"
    );
    assert!(setup.folder("main").symlink_metadata().is_err());
    assert!(SledStore::open(elsewhere.path()).is_ok());
}

#[derive(Default)]
struct DisabledAccounts(Mutex<Vec<String>>);

#[async_trait]
impl ChannelEventSink for DisabledAccounts {
    async fn emit(&self, event: ChannelEvent) {
        if let ChannelEvent::AccountDisabled { account_id, .. } = event {
            self.0.lock().unwrap().push(account_id);
        }
    }

    async fn dispatch_to_chat(
        &self,
        _text: &str,
        _reply_to: antre_channels::ChannelReplyTarget,
        _meta: antre_channels::ChannelMessageMeta,
    ) {
    }

    async fn dispatch_command(
        &self,
        _command: &str,
        _reply_to: antre_channels::ChannelReplyTarget,
        _sender_id: Option<&str>,
    ) -> ChannelResult<String> {
        Ok(String::new())
    }

    async fn request_disable_account(&self, _type: &str, _account_id: &str, _reason: &str) {}
}

/// WhatsApp confirms an unlink with the event it sends when the phone unlinks
/// Antre. Only the second is news for the user.
#[tokio::test]
async fn the_logout_of_a_removal_is_not_announced_as_a_problem() {
    let sink = Arc::new(DisabledAccounts::default());
    let data_dir = tempfile::tempdir().unwrap();
    let mut plugin =
        WhatsAppPlugin::new(data_dir.path().to_path_buf()).with_event_sink(Arc::clone(&sink) as _);
    let logged_out = Arc::new(Event::LoggedOut(LoggedOut {
        on_connect: false,
        reason: ConnectFailureReason::LoggedOut,
    }));

    for account_id in ["by-the-phone", "by-a-removal"] {
        plugin
            .start_account(account_id, no_settings())
            .await
            .unwrap();
        let state = Arc::new(plugin.take_state(account_id).unwrap());
        if account_id == "by-a-removal" {
            state.link.start_removal();
        }
        let client = Arc::clone(&state.client);

        handle_event(
            Arc::clone(&logged_out),
            client,
            Arc::clone(&state),
            Arc::default(),
        )
        .await;

        assert!(state.link.is_logged_out());
        Connection::of(&state).end(account_id).await;
    }

    assert_eq!(*sink.0.lock().unwrap(), ["by-the-phone"]);
}
