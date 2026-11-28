//! Roles: features ask for "the image model of OpenAI" instead of naming an
//! id that retires a few months later.

use serde::Deserialize;

use crate::{
    catalog::{ModelCatalog, ResolvedModel},
    types::ModelKind,
};

const RECOMMENDED: &str = include_str!("../data/recommended.toml");

/// Which slot of a provider's picks a role fills.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RoleTier {
    /// The provider's best models for the kind.
    #[default]
    Default,
    /// Cheap, fast models for background side tasks (reviews, curation).
    Utility,
}

/// A curated, ordered list of picks for one provider and kind.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RoleEntry {
    pub provider: String,
    pub kind: ModelKind,
    #[serde(default)]
    pub tier: RoleTier,
    pub models: Vec<String>,
}

/// The curated picks (`data/recommended.toml`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct RoleTable {
    #[serde(default, rename = "role")]
    pub entries: Vec<RoleEntry>,
}

impl RoleTable {
    pub fn parse(text: &str) -> crate::Result<Self> {
        Ok(toml::from_str(text)?)
    }

    /// The table compiled into the binary.
    pub fn bundled() -> crate::Result<Self> {
        Self::parse(RECOMMENDED)
    }

    /// Curated ids for a provider and kind, best first.
    #[must_use]
    pub fn recommended(&self, provider: &str, kind: ModelKind) -> &[String] {
        self.recommended_tier(provider, kind, RoleTier::Default)
    }

    /// Curated ids for a provider, kind and tier, best first.
    #[must_use]
    pub fn recommended_tier(&self, provider: &str, kind: ModelKind, tier: RoleTier) -> &[String] {
        self.entries
            .iter()
            .find(|entry| entry.provider == provider && entry.kind == kind && entry.tier == tier)
            .map(|entry| entry.models.as_slice())
            .unwrap_or_default()
    }
}

/// Resolve a utility role: the first curated cheap pick the catalog knows as
/// that kind and not deprecated. Unlike [`pick`] there is no newest-model
/// fallback, which would land on a flagship.
#[must_use]
pub fn pick_utility(
    catalog: &ModelCatalog,
    roles: &RoleTable,
    provider: &str,
    kind: ModelKind,
) -> Option<ResolvedModel> {
    roles
        .recommended_tier(provider, kind, RoleTier::Utility)
        .iter()
        .find_map(|id| {
            let model = catalog.resolve(provider, id, None);
            (model.kind() == kind && !model.status().is_deprecated()).then_some(model)
        })
}

/// Resolve a role: the first curated pick the catalog knows as that kind and
/// not deprecated, else the newest active model of that kind.
#[must_use]
pub fn pick(
    catalog: &ModelCatalog,
    roles: &RoleTable,
    provider: &str,
    kind: ModelKind,
) -> Option<ResolvedModel> {
    let curated = roles.recommended(provider, kind).iter().find_map(|id| {
        let model = catalog.resolve(provider, id, None);
        (model.kind() == kind && !model.status().is_deprecated()).then_some(model)
    });
    curated.or_else(|| {
        catalog
            .models_of_kind(provider, kind)
            .into_iter()
            .find(|model| !model.status().is_deprecated())
    })
}

/// Resolve the chat model a provider-run web search uses: the first curated
/// utility pick, then the first default pick, then the newest active chat
/// model, keeping only models the catalog flags with `web_search`.
#[must_use]
pub fn pick_web_search(
    catalog: &ModelCatalog,
    roles: &RoleTable,
    provider: &str,
) -> Option<ResolvedModel> {
    let searches = |model: &ResolvedModel| {
        model.kind() == ModelKind::Chat
            && !model.status().is_deprecated()
            && model.spec.web_search == Some(true)
    };
    roles
        .recommended_tier(provider, ModelKind::Chat, RoleTier::Utility)
        .iter()
        .chain(roles.recommended(provider, ModelKind::Chat))
        .map(|id| catalog.resolve(provider, id, None))
        .find(searches)
        .or_else(|| {
            catalog
                .models_of_kind(provider, ModelKind::Chat)
                .into_iter()
                .find(searches)
        })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        crate::{
            catalog::Source,
            types::{ModelSpec, ModelStatus},
        },
    };

    #[test]
    fn recommended_ids_exist_and_are_active() {
        let catalog = ModelCatalog::bundled().unwrap();
        let roles = RoleTable::bundled().unwrap();
        assert!(!roles.entries.is_empty());
        for entry in &roles.entries {
            assert!(
                !entry.models.is_empty(),
                "{} {:?}",
                entry.provider,
                entry.kind
            );
            for id in &entry.models {
                let model = catalog.resolve(&entry.provider, id, None);
                assert!(
                    catalog.known_ids(&entry.provider).contains(id),
                    "recommended {}::{id} is not in the bundled catalog",
                    entry.provider
                );
                assert_eq!(
                    model.kind(),
                    entry.kind,
                    "recommended {}::{id} has the wrong kind",
                    entry.provider
                );
                assert!(
                    !model.status().is_deprecated(),
                    "recommended {}::{id} is deprecated in the bundled catalog",
                    entry.provider
                );
            }
        }
    }

    #[test]
    fn pick_prefers_curated_then_newest_active() {
        let catalog = ModelCatalog::bundled().unwrap();
        let roles = RoleTable::bundled().unwrap();
        let image = pick(&catalog, &roles, "openai", ModelKind::Image).unwrap();
        assert_eq!(image.id(), "gpt-image-2.6-flare");
        let tts = pick(&catalog, &roles, "openai", ModelKind::Tts).unwrap();
        assert_eq!(tts.id(), "gpt-4o-mini-tts");
        assert!(pick(&catalog, &roles, "custom-none", ModelKind::Image).is_none());
    }

    #[test]
    fn pick_skips_curated_ids_deprecated_at_runtime() {
        let mut catalog = ModelCatalog::bundled().unwrap();
        let roles = RoleTable::parse(
            r#"
            [[role]]
            provider = "openai"
            kind = "image"
            models = ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"]
            "#,
        )
        .unwrap();
        catalog.set_provider_rows(Source::Live, "openai", vec![ModelSpec {
            status: Some(ModelStatus::Deprecated),
            ..ModelSpec::new("gpt-image-2.6-flare")
        }]);
        let image = pick(&catalog, &roles, "openai", ModelKind::Image).unwrap();
        assert_eq!(image.id(), "gpt-image-2.6-sunburst");
    }

    #[test]
    fn web_search_pick_uses_the_capability_flag() {
        let catalog = ModelCatalog::bundled().unwrap();
        let roles = RoleTable::bundled().unwrap();
        for provider in ["anthropic", "openai", "gemini"] {
            let model = pick_web_search(&catalog, &roles, provider)
                .unwrap_or_else(|| panic!("no web search model for {provider}"));
            assert_eq!(model.spec.web_search, Some(true), "{provider}");
            assert_eq!(model.kind(), ModelKind::Chat, "{provider}");
        }
        assert!(pick_web_search(&catalog, &roles, "deepseek").is_none());
        let gemma = catalog.resolve("gemini", "gemma-4-31b-it", None);
        assert_eq!(gemma.spec.web_search, Some(false));
    }

    #[test]
    fn web_search_pick_skips_curated_models_without_the_flag() {
        let mut catalog = ModelCatalog::bundled().unwrap();
        let roles = RoleTable::parse(
            r#"
            [[role]]
            provider = "anthropic"
            kind = "chat"
            tier = "utility"
            models = ["claude-haiku-5-5"]

            [[role]]
            provider = "anthropic"
            kind = "chat"
            models = ["claude-sonnet-5-5"]
            "#,
        )
        .unwrap();
        catalog.set_provider_rows(Source::Override, "anthropic", vec![ModelSpec {
            web_search: Some(false),
            ..ModelSpec::new("claude-haiku-5-5")
        }]);
        let model = pick_web_search(&catalog, &roles, "anthropic").unwrap();
        assert_eq!(model.id(), "claude-sonnet-5-5");
    }
}
