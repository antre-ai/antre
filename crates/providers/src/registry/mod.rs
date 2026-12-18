//! Provider registry: model registration, lookup, discovery, and lifecycle.

pub mod accounts;
mod catalog_bridge;
mod choice;
mod core;
mod custom;
mod discovery;
mod genai;
#[cfg(test)]
mod hosted_tests;
#[cfg(feature = "provider-kimi-code")]
mod kimi_code;
mod listing;
mod model_list;
mod registered_model;
pub mod registration;
#[cfg(test)]
mod tests;
mod unavailable_account;

pub(crate) use self::{accounts::lead_account, catalog_bridge::record_catalog_mismatch};
pub use self::{
    accounts::lead_config,
    catalog_bridge::{
        CatalogMismatch, ModelCatalogDetails, catalog_mismatch, model_catalog_details,
        run_context_probes, set_live_cache_dir,
    },
    choice::ResolvedModel,
    core::*,
    discovery::DiscoveryReport,
};
