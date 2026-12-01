//! Server side of the session's git workflow: status, staging, commit, push,
//! pull requests and rebase on the session's worktree, and the watch on the
//! pull requests opened from sessions. The UI's outward actions run only on
//! a click; the agent's own (`git_push`, `pr_reply`) follow the session's
//! permission mode.

pub mod agent_tools;
pub mod github;
pub mod github_review;
pub mod repo;
pub mod suggest;
pub mod token;
pub mod watch;
pub mod watch_store;
pub mod watcher;
