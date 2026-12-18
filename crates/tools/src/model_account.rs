//! The provider account chosen next to a model: checked when it is saved,
//! and looked up again later to tell that it was deleted.

use std::collections::HashSet;

use {
    antre_agents::model::AccountRef,
    antre_providers::{ProviderRegistry, ResolvedModel},
};

use crate::{Error, Result};

/// Tool parameter naming an account.
pub const ACCOUNT_PARAMS: &[&str] = &["account", "account_id", "accountId"];

/// What agents read about that parameter.
pub const ACCOUNT_PARAM_DESCRIPTION: &str = "Optional account (id or slug) of the model's provider, when it has several. Omit for Automatic.";

/// The choice as the model's provider sees it. Without a model, as the first
/// provider that knows the account does, starting with the default one.
fn resolve(
    registry: &ProviderRegistry,
    model: Option<&str>,
    account: &str,
) -> Option<ResolvedModel> {
    if let Some(model) = model {
        return Some(registry.resolve_choice(model, Some(account)));
    }
    let default = registry
        .first_with_tools()
        .or_else(|| registry.first())
        .map(|provider| provider.id().to_string());
    let mut seen = HashSet::new();
    let mut unknown = None;
    let one_per_provider = registry
        .list_models()
        .iter()
        .filter(|info| seen.insert(info.provider.as_str()))
        .map(|info| info.id.clone());
    for model in default.into_iter().chain(one_per_provider) {
        let resolved = registry.resolve_choice(&model, Some(account));
        if resolved.account.is_some() {
            return Some(resolved);
        }
        if resolved.removed_label.is_some() && unknown.is_none() {
            unknown = Some(resolved);
        }
    }
    unknown
}

/// The account `account` (id or slug) names for `model`, or an error to show
/// the person who chose it.
pub fn check(
    registry: &ProviderRegistry,
    model: Option<&str>,
    account: &str,
) -> Result<AccountRef> {
    resolve(registry, model, account)
        .and_then(|resolved| resolved.account)
        .ok_or_else(|| {
            let provider = model.and_then(antre_common::model_provider::provider_of);
            Error::message(match provider {
                Some(provider) => format!("unknown account '{account}' for provider '{provider}'"),
                None => format!("unknown account '{account}'"),
            })
        })
}

/// The name of the account a saved choice lost, when it was deleted since.
#[must_use]
pub fn removed_label(
    registry: &ProviderRegistry,
    model: Option<&str>,
    account: Option<&str>,
) -> Option<String> {
    let account = account.filter(|account| !account.is_empty())?;
    resolve(registry, model, account)?.removed_label
}
