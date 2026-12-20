//! Service trait interfaces for domain services.
//!
//! Each trait has a `Noop` implementation that returns empty/default responses,
//! allowing the gateway to run standalone before domain crates are wired in.

mod error;
mod interfaces;

pub use crate::{
    error::{ServiceError, ServiceResult},
    interfaces::*,
};

#[cfg(test)]
mod tests;
