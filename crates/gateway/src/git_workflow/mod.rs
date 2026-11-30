//! Server side of the session's git workflow: status, staging, commit, push,
//! pull requests and rebase on the session's worktree. Outward actions run
//! only from an explicit user request; the agent drafts text, never sends.

pub mod github;
pub mod repo;
pub mod suggest;
pub mod token;
