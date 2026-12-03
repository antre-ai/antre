use std::sync::{Arc, OnceLock};

use antre_tools::browser::AgentBrowsers;

use super::terminal_log::TerminalLogs;

/// State the panes share with the agent's tools.
#[derive(Default)]
pub struct SidePanes {
    pub terminal_logs: Arc<TerminalLogs>,
    /// Set when the browser tool is registered (browser support enabled).
    pub browsers: OnceLock<AgentBrowsers>,
    /// Set when `[tools.emulators]` is enabled and an SDK was found.
    #[cfg(feature = "emulators")]
    pub emulators: OnceLock<Arc<antre_devices::emulators::Emulators>>,
    /// Set when `[tools.desktop]` is enabled on a supported platform.
    #[cfg(feature = "desktop-preview")]
    pub desktop: OnceLock<Arc<antre_devices::desktop::Desktop>>,
}
