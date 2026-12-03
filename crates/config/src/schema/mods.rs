use serde::{Deserialize, Serialize};

/// `[mods]`: the mod runtime (WASM components with consent-gated
/// capabilities). Installed mods and grants live in `data_dir()/mods/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ModsConfig {
    /// Load installed mods and expose the `mods.*` API.
    pub enabled: bool,
    /// Fuel (roughly, WASM instructions) per call into a mod.
    pub fuel: u64,
    /// Memory limit per call, in MiB.
    pub memory_mb: u32,
    /// Wall-clock limit per call, in milliseconds.
    pub timeout_ms: u64,
    /// Epoch tick used to enforce `timeout_ms`, in milliseconds.
    pub epoch_interval_ms: u64,
    /// Largest string a mod may return from one call, in KiB.
    pub max_output_kb: u32,
    /// Pin filesystem shell hooks by content: hooks that change or appear
    /// after the first run stay disabled until approved.
    pub pin_shell_hooks: bool,
    /// `[mods.registry]`: where signed mods are listed.
    pub registry: ModsRegistryConfig,
}

/// `[mods.registry]`. Only the location is configurable: the index is always
/// verified against the registry workflow pinned in the binary, and every
/// archive against its publisher's signature. There is deliberately no key
/// that turns verification off.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ModsRegistryConfig {
    /// List and install mods from the registry.
    pub enabled: bool,
    /// Base URL serving `index.toml` and its signatures (`https://` only).
    /// A mirror works because it serves the same signed files.
    pub url: String,
}

/// GitHub Pages of the `antre-ai/mods` repository.
pub const DEFAULT_MODS_REGISTRY_URL: &str = "https://antre-ai.github.io/mods";

impl Default for ModsRegistryConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            url: DEFAULT_MODS_REGISTRY_URL.to_string(),
        }
    }
}

impl Default for ModsConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            fuel: 50_000_000,
            memory_mb: 32,
            timeout_ms: 10_000,
            epoch_interval_ms: 50,
            max_output_kb: 1024,
            pin_shell_hooks: true,
            registry: ModsRegistryConfig::default(),
        }
    }
}
