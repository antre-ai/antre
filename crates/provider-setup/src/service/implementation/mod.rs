//! `LiveProviderSetupService` — the runtime implementation of
//! `ProviderSetupService` that manages provider credentials, OAuth flows,
//! key validation, and provider registry rebuilds.

#[path = "../support.rs"]
mod support;

mod accounts;
mod available;
mod credentials;
mod custom;
mod external;
mod oauth;
mod service;
mod validate;

pub use service::*;

// Re-export items needed by tests via `super::*`.
#[cfg(test)]
use {crate::known_providers::known_providers, secrecy::SecretString};

#[cfg(test)]
#[path = "../tests.rs"]
mod tests;

#[cfg(test)]
#[path = "../oauth_account_tests.rs"]
mod oauth_account_tests;

#[cfg(test)]
#[path = "../account_tests.rs"]
mod account_tests;

#[cfg(test)]
#[path = "../secrecy_tests.rs"]
mod secrecy_tests;
