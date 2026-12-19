//! Shared types, error definitions, and utilities used across all antre crates.

pub mod account_limit;
pub mod context_command;
pub mod error;
pub mod hooks;
pub mod http_client;
pub mod model_provider;
pub mod outside_page;
#[cfg(feature = "process")]
pub mod process_tree;
pub mod secret_serde;
pub mod shell;
pub mod ssrf;
pub mod types;

pub use {
    account_limit::AccountLimitKind,
    error::{AntreError, Error, FromMessage, Result},
};
