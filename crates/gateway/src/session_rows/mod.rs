//! State shown on each row of the session list: what the agent is doing,
//! unread replies, and the session's branch or pull request.

pub mod activity;
pub mod git;
mod service;

pub use {
    activity::{Activity, ActivityTracker, ToolActivity},
    git::{BranchRow, GitRow, GitRows, PrRow},
    service::{SessionRows, mark_seen, observe, record_pull, rows},
};
