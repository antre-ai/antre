use {
    super::*,
    secrecy::SecretString,
    serde::{Deserialize, Serialize},
    std::collections::HashMap,
};

/// Canonical list of known LLM provider names and accepted config-key aliases.
///
/// This is the **single source of truth** for provider name validation.
/// Config validation (`semantic.rs`) uses this to detect typos, and
/// `antre-providers` cross-validates its registrations against it.
///
/// The list includes both canonical provider names (used in registration)
/// and config-key aliases that users may write in `[providers.<name>]`
/// sections (e.g. `"local"` is an alias for `"local-llm"`, mapped at
/// runtime by `ProvidersConfig::provider_entry`).
///
/// When adding a new provider, add its config name here.  A compile-time
/// test in `antre-providers` will fail if a registered provider is
/// missing from this list.
pub const KNOWN_PROVIDER_NAMES: &[&str] = &[
    // Built-in providers (always available)
    "anthropic",
    "openai",
    // OpenAI-compatible providers (table-driven)
    "alibaba-coding",
    "cerebras",
    "deepinfra",
    "deepseek",
    "fireworks",
    "gemini",
    "lmstudio",
    "minimax",
    "mistral",
    "moonshot",
    "nearai",
    "ollama",
    "openrouter",
    "venice",
    "zai",
    "zai-code",
    // Hosted OpenAI-compatible providers (table-driven)
    "alibaba",
    "azure",
    "baseten",
    "bedrock",
    "byteplus",
    "chutes",
    "cloudflare",
    "cohere",
    "huggingface",
    "longcat",
    "nebius",
    "novita",
    "nvidia",
    "requesty",
    "sambanova",
    "stepfun",
    "tencent",
    "together",
    "vercel",
    "xiaomi",
    // Feature-gated providers
    "github-copilot",
    "kimi-code",
    "local", // alias for local-llm
    "local-llm",
    "openai-codex",
    // Providers registered via genai/async-openai backends
    "groq",
    "xai",
    // Multi-protocol proxy (opencode.ai)
    "opencode-zen",
];

/// OAuth provider configuration (e.g. openai-codex).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthProviderConfig {
    pub client_id: String,
    pub auth_url: String,
    pub token_url: String,
    pub redirect_uri: String,
    #[serde(default)]
    pub scopes: Vec<String>,
    #[serde(default)]
    pub callback_port: u16,
}

/// Override configuration for a specific model.
///
/// Used in both `[models.<id>]` (global) and `[providers.<name>.model_overrides.<id>]`
/// (provider-scoped) sections of `antre.toml`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ModelOverride {
    /// Override the context window size (in tokens) for this model.
    ///
    /// When set, this value takes precedence over the built-in heuristic.
    /// Must be between 1 and 10,000,000 (inclusive).
    ///
    /// Provider-scoped overrides (`[providers.<name>.model_overrides.<id>]`)
    /// take precedence over global overrides (`[models.<id>]`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u32>,
}

/// LLM provider configuration.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ProvidersConfig {
    /// Optional allowlist of enabled providers. This also controls which
    /// providers are offered in web UI pickers (onboarding and "add provider"
    /// modal). Empty means all providers are enabled.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub offered: Vec<String>,

    /// Show models the catalog marks deprecated or retired in the chat model
    /// selector. Preferred models are always shown, and every model stays
    /// listed in the settings page.
    #[serde(default, skip_serializing_if = "is_false")]
    pub show_legacy_models: bool,

    /// Accept `claude setup-token` subscription credentials for Anthropic
    /// providers. Off by default: Anthropic's consumer terms reportedly
    /// forbid subscription OAuth in third-party apps, so API keys are the
    /// supported path and setup-tokens are ignored with a warning.
    #[serde(default, skip_serializing_if = "is_false")]
    pub allow_claude_subscription_tokens: bool,

    /// Credentials owned by other tools that Antre may read live, e.g.
    /// `["codex-cli"]` for `~/.codex/auth.json`. Empty (default): such files
    /// are detected and reported, never read or copied without consent.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub external_credentials: Vec<ExternalCredentialSource>,

    /// Provider-specific settings keyed by provider name.
    /// See [`KNOWN_PROVIDER_NAMES`] for the full list of recognised names.
    #[serde(flatten)]
    pub providers: HashMap<String, ProviderEntry>,

    /// Additional local model IDs to register (from local-llm.json).
    /// This is populated at runtime by the gateway and not persisted.
    #[serde(skip)]
    pub local_models: Vec<String>,

    /// Set on the copy the account store fills in: `accounts` then lists
    /// every credential, and nothing else may look one up (environment
    /// variables included). Never read from a file.
    #[serde(skip)]
    pub accounts_resolved: bool,

    /// Old provider ids that now name a provider and one of its accounts.
    /// Filled in by the account store.
    #[serde(skip)]
    pub aliases: HashMap<String, ProviderAlias>,

    /// Deleted accounts by id, to tell the user which one a saved choice
    /// named. Filled in by the account store.
    #[serde(skip)]
    pub removed_accounts: HashMap<String, RemovedProviderAccount>,
}

/// What is left of a deleted account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemovedProviderAccount {
    pub provider: String,
    pub label: String,
}

/// What an old provider id stands for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderAlias {
    pub provider: String,
    /// Account id; `None` is Automatic.
    pub account: Option<String>,
    /// Old model id to new one, for those that changed.
    pub models: HashMap<String, String>,
}

/// What Automatic does on a provider with several accounts.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AutomaticAccount {
    /// Move to the next account when one is limited.
    #[default]
    Rotate,
    /// Always the first account.
    First,
}

/// A credential file owned by another tool.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ExternalCredentialSource {
    /// Codex CLI OAuth tokens in `~/.codex/auth.json` (`openai-codex`).
    CodexCli,
}

/// How tool calling is handled for a provider.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ToolMode {
    /// Detect automatically: native tool API if supported, else text-based fallback.
    #[default]
    Auto,
    /// Force native tool calling API (provider must support it).
    Native,
    /// Force text-based tool calling (prompt injection + parse).
    Text,
    /// Disable all tool support for this provider.
    Off,
}

fn is_default_catalog_mode(mode: &antre_model_catalog::CatalogMode) -> bool {
    matches!(mode, antre_model_catalog::CatalogMode::Live)
}

const fn is_default_tool_mode(v: &ToolMode) -> bool {
    matches!(v, ToolMode::Auto)
}

const fn is_default_cache_retention(v: &CacheRetention) -> bool {
    matches!(v, CacheRetention::Short)
}

/// Wire format for provider HTTP API.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WireApi {
    /// Standard OpenAI Chat Completions format (`/chat/completions`).
    #[default]
    ChatCompletions,
    /// OpenAI Responses API format (`/responses`).
    Responses,
    /// Anthropic Messages API format (`/v1/messages`). For `custom-*`
    /// providers backed by an Anthropic endpoint, with an API key or
    /// `claude setup-token` OAuth credentials.
    Anthropic,
}

/// Prompt cache retention policy for providers that support client-controlled
/// caching (Anthropic direct, Anthropic via OpenRouter/Bedrock).
///
/// - `none`: disable prompt caching (no `cache_control` breakpoints sent).
/// - `short` (default for Anthropic): 5-minute ephemeral cache.
/// - `long`: same as `short` today (Anthropic only supports ephemeral), but
///   signals intent for longer retention when providers add TTL tiers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CacheRetention {
    /// No prompt caching — skip `cache_control` breakpoints entirely.
    None,
    /// Short-lived ephemeral cache (5 min TTL on Anthropic). Default for Anthropic.
    #[default]
    Short,
    /// Long-lived cache. Currently equivalent to `short` (ephemeral), but
    /// reserved for future provider support of extended TTL tiers.
    Long,
}

/// Streaming transport for provider response streams.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProviderStreamTransport {
    /// Use HTTP + SSE streaming (current default).
    #[default]
    Sse,
    /// Use WebSocket mode when supported by the provider API.
    Websocket,
    /// Try WebSocket first, then fall back to SSE on transport/setup failure.
    Auto,
}

/// Configuration for a single LLM provider.
#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ProviderEntry {
    /// Whether this provider is enabled. Defaults to true.
    pub enabled: bool,

    /// Replaced by [`Self::accounts`]; still read as the default account.
    #[serde(
        default,
        serialize_with = "serialize_option_secret",
        skip_serializing_if = "Option::is_none"
    )]
    pub api_key: Option<SecretString>,

    /// A `claude setup-token` OAuth credential (Anthropic subscription).
    ///
    /// When set this takes precedence over `api_key`: requests use Bearer
    /// authorization with the Claude Code identity.
    /// Replaced by [`Self::accounts`]; still read as the default account.
    #[serde(
        default,
        serialize_with = "serialize_option_secret",
        skip_serializing_if = "Option::is_none"
    )]
    pub setup_token: Option<SecretString>,

    /// Override the base URL.
    /// Accepts legacy `url` as an alias for compatibility.
    #[serde(alias = "url")]
    pub base_url: Option<String>,

    /// Preferred models for this provider, shown first in model pickers.
    /// Each entry is a bare wire id or a full model description (context
    /// window, capabilities, cost...; OpenClaw's camelCase names work too).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub models: Vec<antre_model_catalog::ModelEntry>,

    /// An OpenClaw-shaped `{ "models": [...] }` JSON file describing this
    /// provider's models, loaded as-is (e.g. generated by a Nix module).
    /// `models` entries win field by field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub models_file: Option<std::path::PathBuf>,

    /// How the model list is decided: `live` (configured models plus
    /// discovery, the default), `static` (configured models only) or
    /// `live+static` (discovery decides, static entries describe).
    #[serde(default, skip_serializing_if = "is_default_catalog_mode")]
    pub catalog: antre_model_catalog::CatalogMode,

    /// Extra HTTP headers sent with every request to this provider (some
    /// endpoints check the User-Agent). Only from config, never from a
    /// remote catalog.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub headers: HashMap<String, String>,

    /// Probe each model's context window at startup with a request whose
    /// `max_tokens` the server rejects, for endpoints that publish no
    /// window. Off by default.
    #[serde(default, skip_serializing_if = "is_false")]
    pub probe_context_window: bool,

    /// Whether to fetch provider model catalogs dynamically when available.
    #[serde(default = "default_true", skip_serializing_if = "is_true")]
    pub fetch_models: bool,

    /// Streaming transport for this provider (`sse`, `websocket`, `auto`).
    ///
    /// Defaults to `sse` for compatibility.
    #[serde(default, skip_serializing_if = "is_default_provider_stream_transport")]
    pub stream_transport: ProviderStreamTransport,

    /// Wire format for this provider (`chat-completions`, `responses`).
    ///
    /// - `chat-completions` (default): standard `/chat/completions` endpoint.
    /// - `responses`: OpenAI Responses API (`/responses`) format.
    #[serde(default, skip_serializing_if = "is_default_wire_api")]
    pub wire_api: WireApi,

    /// Optional alias for this provider instance.
    ///
    /// When set, this alias is used in metrics labels instead of the provider name.
    /// Useful when configuring multiple instances of the same provider type
    /// (e.g., "anthropic-work", "anthropic-personal").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,

    /// How tool calling is handled for this provider.
    ///
    /// - `auto` (default): use native tool API if the provider supports it,
    ///   otherwise fall back to text-based prompt injection.
    /// - `native`: force native tool calling.
    /// - `text`: force text-based tool calling.
    /// - `off`: disable all tools for this provider.
    #[serde(default, skip_serializing_if = "is_default_tool_mode")]
    pub tool_mode: ToolMode,

    /// Prompt cache retention policy.
    ///
    /// - `none`: disable prompt caching entirely.
    /// - `short` (default): ephemeral 5-minute cache (Anthropic).
    /// - `long`: same as `short` today, reserved for future extended TTL.
    ///
    /// Only affects providers that support client-controlled caching
    /// (Anthropic direct, Anthropic via OpenRouter). Has no effect on
    /// providers with automatic server-side caching (OpenAI, DeepSeek, Ollama).
    #[serde(default, skip_serializing_if = "is_default_cache_retention")]
    pub cache_retention: CacheRetention,

    /// Whether to use OpenAI strict mode for tool schemas.
    ///
    /// - `true`: force strict mode (`additionalProperties: false`, all properties
    ///   required, optional properties made nullable via array-form types).
    /// - `false`: skip strict-mode patching. Use this for providers that reject
    ///   array-form types like `["boolean", "null"]` (e.g. Google/Gemini).
    /// - unset (default): auto-detect based on provider. OpenRouter and Gemini
    ///   default to non-strict; all others default to strict.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strict_tools: Option<bool>,

    /// Tool policy override for this provider. When set, these allow/deny
    /// rules are merged on top of the global `[tools.policy]` for requests
    /// routed through this provider.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy: Option<ToolPolicyConfig>,

    /// Per-model overrides for context window and other model-specific settings.
    ///
    /// Keys are normalized model IDs (as displayed in the chat UI).
    /// These take precedence over global `[models.<id>]` overrides.
    ///
    /// ```toml
    /// [providers.zai-code.models.glm-5-turbo]
    /// context_window = 200_000
    /// ```
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub model_overrides: HashMap<String, ModelOverride>,

    /// Seconds of inactivity before auto-unloading local models.
    ///
    /// Only meaningful for `[providers.local-llm]`. Per-model values in
    /// `local-llm.json` override this global default. `0` = never unload.
    /// `None` (default) = models stay loaded indefinitely.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle_timeout_secs: Option<u64>,

    /// Timeout in seconds for completion-based model probes.
    ///
    /// When the lightweight catalog check (`GET /v1/models`) is unavailable,
    /// probing falls back to sending a completion request. This setting
    /// controls how long to wait for that fallback.
    ///
    /// Increase this for local LLM servers that need time to load large
    /// models on first request (e.g. llama.cpp with 100B+ models).
    ///
    /// `None` (default) uses the built-in 30-second timeout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub probe_timeout_secs: Option<u64>,

    /// The credentials this provider is called with, in order. Accounts
    /// added in the web UI live in the database, not here.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub accounts: Vec<ProviderAccount>,

    /// What Automatic does with several accounts; `rotate` when unset here
    /// and in the web UI.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub automatic: Option<AutomaticAccount>,

    /// The OAuth login whose tokens this entry's models use; the default
    /// login when unset. Set at runtime on the single-account copies built
    /// for rotation, never read from or written to a file.
    #[serde(skip)]
    pub oauth_account: Option<String>,

    /// This entry is one account's copy of the provider: only its own
    /// credential may be used, never one from the environment or the token
    /// store, which would be another account's. Set at runtime.
    #[serde(skip)]
    pub account_scoped: bool,
}

/// One credential of a provider (see [`ProviderEntry::accounts`]).
#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ProviderAccount {
    /// Stable identifier, unique within the provider.
    pub id: String,
    /// `false` keeps the account listed but never calls it.
    #[serde(skip_serializing_if = "is_true")]
    pub enabled: bool,
    /// Name shown in the UI; the id when empty.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(
        serialize_with = "serialize_option_secret",
        skip_serializing_if = "Option::is_none"
    )]
    pub api_key: Option<SecretString>,
    /// Anthropic `claude setup-token` credential for this account.
    #[serde(
        serialize_with = "serialize_option_secret",
        skip_serializing_if = "Option::is_none"
    )]
    pub setup_token: Option<SecretString>,
    /// Endpoint for this account; the provider's `base_url` when unset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    /// An OAuth login (Codex, Copilot, Kimi Code): its tokens are in the
    /// OAuth token store under this account's id, not in this file.
    #[serde(skip_serializing_if = "is_false")]
    pub oauth: bool,
    /// Old custom provider this account takes over: sessions, agents and
    /// crons that name it open on this account.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replaces: Option<String>,
    /// Model ids that differ on the old provider, old to new.
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub replaces_models: HashMap<String, String>,
    /// Account id in the database; set by the account store.
    #[serde(skip)]
    pub uid: Option<String>,
    /// Used by Automatic only when the provider has no other usable
    /// account; set by the account store.
    #[serde(skip)]
    pub standby: bool,
    /// Why the account cannot be called now; set by the account store.
    #[serde(skip)]
    pub unavailable: Option<AccountUnavailable>,
}

/// Why an account cannot be called, whatever its limits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountUnavailable {
    /// Turned off by the user.
    Disabled,
    /// No credential: the variable is not set, or the login is gone.
    Missing,
    /// Encrypted with a vault that is locked.
    Locked,
    /// A Claude subscription token while
    /// `allow_claude_subscription_tokens` is off.
    Ignored,
}

impl Default for ProviderAccount {
    fn default() -> Self {
        Self {
            id: String::new(),
            enabled: true,
            label: None,
            api_key: None,
            setup_token: None,
            base_url: None,
            oauth: false,
            replaces: None,
            replaces_models: HashMap::new(),
            uid: None,
            standby: false,
            unavailable: None,
        }
    }
}

impl ProviderAccount {
    /// Whether the account carries an API key or a setup token, or is an
    /// OAuth login.
    #[must_use]
    pub fn has_credential(&self) -> bool {
        if self.oauth {
            return true;
        }
        let filled = |secret: &Option<SecretString>| {
            secret
                .as_ref()
                .is_some_and(|value| !value.expose_secret().trim().is_empty())
        };
        filled(&self.api_key) || filled(&self.setup_token)
    }

    /// The label, or the id when no label is set.
    #[must_use]
    pub fn display_label(&self) -> &str {
        self.label
            .as_deref()
            .map(str::trim)
            .filter(|label| !label.is_empty())
            .unwrap_or(&self.id)
    }
}

impl std::fmt::Debug for ProviderAccount {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProviderAccount")
            .field("id", &self.id)
            .field("label", &self.label)
            .field("api_key", &self.api_key.as_ref().map(|_| "[REDACTED]"))
            .field(
                "setup_token",
                &self.setup_token.as_ref().map(|_| "[REDACTED]"),
            )
            .field("base_url", &self.base_url)
            .field("oauth", &self.oauth)
            .field("enabled", &self.enabled)
            .field("standby", &self.standby)
            .field("replaces", &self.replaces)
            .field("unavailable", &self.unavailable)
            .finish()
    }
}

impl std::fmt::Debug for ProviderEntry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProviderEntry")
            .field("enabled", &self.enabled)
            .field("api_key", &self.api_key.as_ref().map(|_| "[REDACTED]"))
            .field("base_url", &self.base_url)
            .field("models", &self.models)
            .field("fetch_models", &self.fetch_models)
            .field("stream_transport", &self.stream_transport)
            .field("wire_api", &self.wire_api)
            .field("alias", &self.alias)
            .field("tool_mode", &self.tool_mode)
            .field("cache_retention", &self.cache_retention)
            .field("strict_tools", &self.strict_tools)
            .field("policy", &self.policy)
            .field("model_overrides", &self.model_overrides)
            .field("probe_timeout_secs", &self.probe_timeout_secs)
            .field("accounts", &self.accounts)
            .field("oauth_account", &self.oauth_account)
            .finish()
    }
}

impl Default for ProviderEntry {
    fn default() -> Self {
        Self {
            enabled: true,
            api_key: None,
            setup_token: None,
            base_url: None,
            models: Vec::new(),
            models_file: None,
            catalog: antre_model_catalog::CatalogMode::Live,
            headers: HashMap::new(),
            probe_context_window: false,
            fetch_models: true,
            stream_transport: ProviderStreamTransport::Sse,
            wire_api: WireApi::ChatCompletions,
            alias: None,
            tool_mode: ToolMode::Auto,
            cache_retention: CacheRetention::Short,
            strict_tools: None,
            policy: None,
            model_overrides: HashMap::new(),
            idle_timeout_secs: None,
            probe_timeout_secs: None,
            accounts: Vec::new(),
            automatic: None,
            oauth_account: None,
            account_scoped: false,
        }
    }
}

impl ProvidersConfig {
    fn normalize_provider_name(value: &str) -> String {
        value.trim().to_ascii_lowercase()
    }

    fn provider_name_matches(left: &str, right: &str) -> bool {
        if left == right {
            return true;
        }
        matches!(
            (left, right),
            ("local", "local-llm") | ("local-llm", "local")
        )
    }

    fn is_offered(&self, name: &str) -> bool {
        if self.offered.is_empty() {
            return true;
        }
        let normalized = Self::normalize_provider_name(name);
        self.offered.iter().any(|entry| {
            let offered = Self::normalize_provider_name(entry);
            Self::provider_name_matches(&offered, &normalized)
        })
    }

    fn provider_entry(&self, name: &str) -> Option<&ProviderEntry> {
        match name {
            "local" => self
                .providers
                .get("local")
                .or_else(|| self.providers.get("local-llm")),
            "local-llm" => self
                .providers
                .get("local-llm")
                .or_else(|| self.providers.get("local")),
            _ => self.providers.get(name),
        }
    }

    /// A copy where each provider with accounts but no credential of its own
    /// takes its first account's, so discovery and the main registration see
    /// the provider as configured. `None` when nothing needs filling.
    #[must_use]
    pub fn with_account_credentials(&self) -> Option<Self> {
        let missing = |entry: &ProviderEntry| {
            entry.api_key.is_none()
                && entry.setup_token.is_none()
                && entry.accounts.iter().any(ProviderAccount::has_credential)
        };
        if !self.providers.values().any(missing) {
            return None;
        }
        let mut filled = self.clone();
        for entry in filled.providers.values_mut() {
            if !missing(entry) {
                continue;
            }
            if let Some(first) = entry.accounts.iter().find(|a| a.has_credential()) {
                if first.oauth {
                    entry.oauth_account = Some(first.id.clone());
                    continue;
                }
                entry.api_key = first.api_key.clone();
                entry.setup_token = first.setup_token.clone();
                if entry.base_url.is_none() {
                    entry.base_url = first.base_url.clone();
                }
            }
        }
        Some(filled)
    }

    /// Check if a provider is enabled (defaults to true if not configured).
    pub fn is_enabled(&self, name: &str) -> bool {
        if !self.is_offered(name) {
            return false;
        }
        self.provider_entry(name).is_none_or(|e| e.enabled)
    }

    /// Get the configured entry for a provider, if any.
    pub fn get(&self, name: &str) -> Option<&ProviderEntry> {
        self.provider_entry(name)
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod external_credentials_tests {
    use super::*;

    #[test]
    fn external_credentials_default_to_none() {
        let config: ProvidersConfig = toml::from_str("").unwrap();
        assert!(config.external_credentials.is_empty());
    }

    #[test]
    fn external_credentials_parse_known_sources_only() {
        let config: ProvidersConfig =
            toml::from_str(r#"external_credentials = ["codex-cli"]"#).unwrap();
        assert_eq!(config.external_credentials, [
            ExternalCredentialSource::CodexCli
        ]);
        assert!(
            toml::from_str::<ProvidersConfig>(r#"external_credentials = ["claude-cli"]"#).is_err()
        );
    }

    #[test]
    fn first_oauth_account_becomes_the_login_of_the_main_registration() {
        let config: ProvidersConfig = toml::from_str(
            r#"
[[openai-codex.accounts]]
id = "work"
oauth = true
"#,
        )
        .unwrap();
        let account = &config.providers["openai-codex"].accounts[0];
        assert!(account.oauth && account.has_credential());

        let filled = config.with_account_credentials().unwrap();
        let entry = &filled.providers["openai-codex"];
        assert_eq!(entry.oauth_account.as_deref(), Some("work"));
        assert!(entry.api_key.is_none());

        let written = toml::to_string(&filled).unwrap();
        assert!(!written.contains("oauth_account"), "{written}");
        assert!(written.contains("oauth = true"), "{written}");
    }
}
