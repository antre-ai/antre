//! Background services that need the chat runtime: quota-wait resumes, the
//! learning loop and the config watcher.

use std::{path::Path, sync::Arc};

use crate::state::GatewayState;

pub(super) fn start(state: &Arc<GatewayState>, data_dir: &Path) {
    antre_chat::quota_wait::configure(
        state.config().chat.quota_wait.clone(),
        Some(data_dir.join("chat").join("quota-waits.json")),
    );
    antre_chat::quota_wait::restore(&crate::chat::GatewayChatRuntime::from_state(Arc::clone(
        state,
    )));
    crate::learning::start(state, data_dir);
    #[cfg(feature = "file-watcher")]
    crate::config_reload::spawn_watcher(Arc::clone(state));
}
