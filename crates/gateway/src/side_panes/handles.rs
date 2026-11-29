use std::sync::{Arc, OnceLock};

use antre_tools::browser::AgentBrowsers;

use super::terminal_log::TerminalLogs;

/// State the panes share with the agent's tools.
#[derive(Default)]
pub struct SidePanes {
    pub terminal_logs: Arc<TerminalLogs>,
    /// Set when the browser tool is registered (browser support enabled).
    pub browsers: OnceLock<AgentBrowsers>,
}
