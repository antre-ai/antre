//! Gateway WebSocket/RPC protocol definitions.
//!
//! Protocol version 4 (backward-compatible with v3). All communication uses JSON frames over WebSocket.
//!
//! Frame types:
//! - `RequestFrame`  — client → gateway RPC call (also server → client in v4)
//! - `ResponseFrame` — gateway → client RPC result (also client → server in v4)
//! - `EventFrame`    — gateway → client server-push

pub mod chat_event;
pub mod client_api;
pub mod compaction;
mod external_agent;
mod goal_reason;
pub mod message;
mod message_origin;
mod network_policy;
mod node_exec;
mod permission_mode;
mod types;
pub use {
    external_agent::ExternalAgentKind,
    goal_reason::GoalReason,
    message_origin::{
        BackgroundTaskNotice, BackgroundTaskStatus, GoalTurnNotice, GoalTurnPhase, HookNotice,
        MessageOrigin, SessionSender, SubAgentNotice, SubAgentOutcome,
    },
    network_policy::NetworkPolicy,
    node_exec::*,
    permission_mode::PermissionMode,
    types::*,
};
