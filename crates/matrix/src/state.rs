use std::{
    collections::{HashMap, HashSet},
    future::Future,
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use {
    antre_channels::{ChannelEventSink, message_log::MessageLog, otp::OtpState},
    matrix_sdk::encryption::recovery::IdentityResetHandle,
    tokio_util::{sync::CancellationToken, task::TaskTracker},
    tracing::warn,
};

use crate::config::MatrixAccountConfig;

/// How long the background work of an account has to end.
const STOP_LIMIT: Duration = Duration::from_secs(5);

/// Background work of an account: it ends with the account, and before its
/// files are deleted, since it writes to them.
#[derive(Clone, Default)]
pub struct AccountTasks {
    cancel: CancellationToken,
    tracker: TaskTracker,
    removed: Arc<Mutex<bool>>,
}

impl AccountTasks {
    /// Run a task that ends when the token it gets is cancelled.
    pub(crate) fn spawn<Task>(&self, task: impl FnOnce(CancellationToken) -> Task)
    where
        Task: Future<Output = ()> + Send + 'static,
    {
        self.tracker.spawn(task(self.cancel.clone()));
    }

    /// Write a file of the account, unless the account has been removed.
    pub(crate) fn write<Written>(&self, write: impl FnOnce() -> Written) -> Option<Written> {
        let removed = self.removed.lock().unwrap_or_else(|e| e.into_inner());
        (!*removed).then(write)
    }

    /// Stop for good: nothing is written once this has returned.
    pub(crate) async fn stop_for_removal(&self) {
        self.stop().await;
        *self.removed.lock().unwrap_or_else(|e| e.into_inner()) = true;
    }

    pub(crate) async fn stop(&self) {
        self.cancel.cancel();
        self.tracker.close();
        if tokio::time::timeout(STOP_LIMIT, self.tracker.wait())
            .await
            .is_err()
        {
            warn!("timeout waiting for the background work of a matrix account");
        }
    }
}

/// Pending OIDC login state held between the start and complete phases.
pub(crate) struct OidcPendingState {
    pub client: matrix_sdk::Client,
    pub csrf_state: String,
}

/// Shared account state map.
pub type AccountStateMap = Arc<RwLock<HashMap<String, AccountState>>>;

/// Per-account runtime state.
pub struct AccountState {
    pub account_id: String,
    pub config: MatrixAccountConfig,
    pub client: matrix_sdk::Client,
    pub message_log: Option<Arc<dyn MessageLog>>,
    pub event_sink: Option<Arc<dyn ChannelEventSink>>,
    pub tasks: AccountTasks,
    pub bot_user_id: String,
    pub ownership_startup_error: Option<String>,
    pub initial_sync_complete: AtomicBool,
    pub pending_identity_reset: Mutex<Option<IdentityResetHandle>>,
    /// In-memory OTP challenges (std::sync::Mutex — never held across .await).
    pub otp: Mutex<OtpState>,
    /// In-memory Matrix verification flow state.
    pub verification: Mutex<VerificationRuntimeState>,
    /// Pending OIDC login state (between start and complete phases).
    pub(crate) oidc_pending: Mutex<Option<OidcPendingState>>,
}

impl AccountState {
    pub fn initial_sync_complete(&self) -> bool {
        self.initial_sync_complete.load(Ordering::Relaxed)
    }

    pub fn mark_initial_sync_complete(&self) {
        self.initial_sync_complete.store(true, Ordering::Relaxed);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerificationPrompt {
    pub flow_id: String,
    pub other_user_id: String,
    pub room_id: Option<String>,
    pub emoji_lines: Vec<String>,
}

#[derive(Debug, Default)]
pub struct VerificationRuntimeState {
    pub watched_flows: HashSet<String>,
    pub prompts: HashMap<String, VerificationPrompt>,
    pub recent_utd_notice_by_room: HashMap<String, Instant>,
}
