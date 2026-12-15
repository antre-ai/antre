//! Mapping between Antre provider ids and models.dev provider ids.

/// The models.dev entries behind one Antre provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ModelsDevMapping {
    /// Entries that say which models the provider serves, one per regional
    /// endpoint (global, China). The one whose `api` matches the configured
    /// base URL is used, else the first one models.dev has.
    pub listing: &'static [&'static str],
    /// Entries read only for metadata of ids the provider lists (Kimi Code's
    /// plan ids are listed by the plan, described by Moonshot too).
    pub metadata: &'static [&'static str],
}

const fn listed(listing: &'static [&'static str]) -> ModelsDevMapping {
    ModelsDevMapping {
        listing,
        metadata: &[],
    }
}

const fn metadata_only(metadata: &'static [&'static str]) -> ModelsDevMapping {
    ModelsDevMapping {
        listing: &[],
        metadata,
    }
}

/// models.dev entries for an Antre provider. Empty for unknown and custom
/// providers.
#[must_use]
pub fn mapping(provider: &str) -> ModelsDevMapping {
    match provider {
        "anthropic" => listed(&["anthropic"]),
        "openai" => listed(&["openai"]),
        // Codex serves a subset of OpenAI's models and models.dev has no
        // entry for it: OpenAI's list would offer API-only models.
        "openai-codex" => metadata_only(&["openai"]),
        "github-copilot" => listed(&["github-copilot"]),
        "gemini" => listed(&["google"]),
        "mistral" => listed(&["mistral"]),
        "cerebras" => listed(&["cerebras"]),
        "groq" => listed(&["groq"]),
        "xai" => listed(&["xai"]),
        "deepseek" => listed(&["deepseek"]),
        "moonshot" => listed(&["moonshotai", "moonshotai-cn"]),
        "kimi-code" => ModelsDevMapping {
            listing: &["kimi-code-plan-global", "kimi-code-plan-cn"],
            metadata: &["moonshotai"],
        },
        "zai" => listed(&["zai"]),
        "zai-code" => ModelsDevMapping {
            listing: &["zai-coding-plan"],
            metadata: &["zai"],
        },
        "minimax" => listed(&["minimax"]),
        "fireworks" => listed(&["fireworks-ai"]),
        "deepinfra" => listed(&["deepinfra"]),
        "openrouter" => listed(&["openrouter"]),
        "venice" => listed(&["venice"]),
        "nearai" => listed(&["nearai"]),
        // A local server serves what is installed, not a published list.
        "lmstudio" => metadata_only(&["lmstudio"]),
        "alibaba-coding" => listed(&["alibaba-coding-plan"]),
        "opencode-zen" => listed(&["opencode"]),
        "perplexity" => listed(&["perplexity"]),
        "together" => listed(&["togetherai"]),
        "sambanova" => listed(&["sambanova"]),
        "huggingface" => listed(&["huggingface"]),
        "nvidia" => listed(&["nvidia"]),
        "novita" => listed(&["novita-ai"]),
        "chutes" => listed(&["chutes"]),
        "nebius" => listed(&["nebius"]),
        "vercel" => listed(&["vercel"]),
        "requesty" => listed(&["requesty"]),
        "cloudflare" => listed(&["cloudflare-workers-ai"]),
        "baseten" => listed(&["baseten"]),
        "stepfun" => listed(&["stepfun-ai", "stepfun"]),
        "byteplus" => listed(&["byteplus"]),
        "tencent" => listed(&["tencent-tokenhub"]),
        "xiaomi" => listed(&["xiaomi"]),
        "longcat" => listed(&["longcat"]),
        "alibaba" => listed(&["alibaba"]),
        "cohere" => listed(&["cohere"]),
        "bedrock" => listed(&["amazon-bedrock"]),
        // Azure serves deployments the user names; models.dev only knows
        // the underlying models.
        "azure" => metadata_only(&["azure"]),
        _ => ModelsDevMapping::default(),
    }
}

/// Every models.dev entry holding metadata for an Antre provider, listing
/// entries first.
#[must_use]
pub fn models_dev_ids(provider: &str) -> Vec<&'static str> {
    let mapping = mapping(provider);
    mapping
        .listing
        .iter()
        .chain(mapping.metadata)
        .copied()
        .collect()
}

/// models.dev entries that say which models a provider serves.
#[must_use]
pub fn listing_ids(provider: &str) -> &'static [&'static str] {
    mapping(provider).listing
}

/// models.dev providers whose models are first-party, searched by id when a
/// custom provider (or one without a mapping) serves a well-known model.
pub const FIRST_PARTY_MODELS_DEV_IDS: &[&str] = &[
    "anthropic",
    "openai",
    "google",
    "xai",
    "mistral",
    "deepseek",
    "moonshotai",
    "zai",
    "minimax",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_in_providers_map_to_models_dev() {
        for provider in [
            "anthropic",
            "openai",
            "gemini",
            "zai-code",
            "kimi-code",
            "groq",
            "xai",
        ] {
            assert!(!models_dev_ids(provider).is_empty(), "{provider}");
            assert!(!listing_ids(provider).is_empty(), "{provider}");
        }
        assert!(models_dev_ids("custom-foo").is_empty());
        assert_eq!(models_dev_ids("gemini"), ["google"]);
    }

    #[test]
    fn metadata_entries_never_list_models() {
        assert_eq!(models_dev_ids("kimi-code"), [
            "kimi-code-plan-global",
            "kimi-code-plan-cn",
            "moonshotai"
        ]);
        assert!(!listing_ids("kimi-code").contains(&"moonshotai"));
        assert!(!listing_ids("zai-code").contains(&"zai"));
        assert!(listing_ids("openai-codex").is_empty());
        assert_eq!(models_dev_ids("openai-codex"), ["openai"]);
    }
}
