//! Server side of the panes next to the chat: Files, Changes, Terminal and
//! Browser. The terminal and browser streams themselves are served by
//! `antre-web`; this module holds what they share with the agent.

pub mod changes;
pub mod files;
mod handles;
pub mod raw;
pub mod terminal_log;
pub mod workspace;

pub use handles::SidePanes;
