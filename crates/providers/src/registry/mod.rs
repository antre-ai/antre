//! Provider registry: model registration, lookup, discovery, and lifecycle.

pub mod accounts;
mod catalog_bridge;
mod core;
mod custom;
mod discovery;
mod genai;
#[cfg(test)]
mod hosted_tests;
#[cfg(feature = "provider-kimi-code")]
mod kimi_code;
mod model_list;
pub mod registration;
#[cfg(test)]
mod tests;

pub(crate) use self::catalog_bridge::record_catalog_mismatch;
pub use self::{
    catalog_bridge::{
        CatalogMismatch, ModelCatalogDetails, catalog_mismatch, model_catalog_details,
        run_context_probes, set_live_cache_dir,
    },
    core::*,
    discovery::DiscoveryReport,
};
