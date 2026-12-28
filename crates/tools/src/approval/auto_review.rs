//! Auto permission mode: a reviewer decides whether a tool call that would
//! ask the user can run on its own. Only calls it judges risky reach the user.

use async_trait::async_trait;

/// What kind of call needs a decision.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewKind {
    Command,
    FileChange,
    McpTool,
    /// A permission request from an external coding agent (ACP).
    AgentAction,
    /// A plan the agent asks to carry out, leaving plan mode.
    Plan,
    /// An action others see: a push, a pull request comment.
    Publish,
    /// Driving an emulator or a desktop window on the gateway host.
    DeviceControl,
    /// A site outside the trusted list, asked for from the sandbox.
    Site,
}

impl ReviewKind {
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Command => "shell command",
            Self::FileChange => "file change",
            Self::McpTool => "MCP tool call",
            Self::AgentAction => "coding agent action",
            Self::Plan => "plan",
            Self::Publish => "outward action (push, pull request comment)",
            Self::DeviceControl => "control of an emulator or desktop window on the host",
            Self::Site => "connection from the sandbox to a site outside the trusted list",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ReviewRequest<'a> {
    pub kind: ReviewKind,
    /// The command, the file change, or the MCP tool and its arguments.
    pub description: &'a str,
    pub session_key: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReviewVerdict {
    /// Run without asking.
    Allow,
    /// Ask the user, showing why.
    Ask { reason: String },
}

#[async_trait]
pub trait AutoReviewer: Send + Sync {
    /// `None` when the session does not use the auto mode: ask as usual.
    async fn review(&self, request: ReviewRequest<'_>) -> Option<ReviewVerdict>;
}
