//! Configuration loading, validation, env substitution, and legacy migration.
//!
//! Config file: `antre.toml` (`antre.yaml` and `antre.json` are deprecated and
//! converted to TOML at startup).
//! Searched in `./` then `~/.config/antre/`.
//!
//! Supports `${ENV_VAR}` substitution in all string values.

pub mod account_slug;
pub mod agent_defs;
pub mod apple_container;
pub mod bind;
pub mod claude_agents;
pub mod container_mounts;
pub mod default_dirs;
pub mod defaults;
pub mod env_subst;
pub mod error;
pub mod human_file;
pub mod legacy_brand;
pub mod loader;
pub mod migrate;
pub mod output_styles;
pub mod process_probe;
pub mod provider_env;
pub mod reload;
pub mod schema;
pub mod template;
pub mod toml_path;
pub mod validate;
pub mod version;

pub use version::VERSION;

pub use account_slug::{ACCOUNT_ID_PREFIX, account_slug, is_account_slug};
#[cfg(target_os = "macos")]
pub use apple_container::{
    apple_container_marked_unhealthy, apple_container_operation_lock,
    mark_apple_container_unhealthy,
};

pub use {
    bind::is_loopback_bind,
    error::{Error, Result},
    loader::{
        ConfigWrite, DEFAULT_SOUL, LoadedWorkspaceMarkdown, TestDataDirRestore,
        WorkspaceMarkdownSource, agent_workspace_dir, agent_workspace_dir_in, agents_path,
        apply_env_overrides, boot_path, clear_config_dir, clear_data_dir, clear_share_dir,
        compact_config, config_dir, content_version, data_dir, data_dir_override,
        discover_and_load, discover_and_load_readonly,
        discover_and_load_readonly_without_agent_defs, editor_toml, extract_yaml_frontmatter,
        find_or_default_config_path, find_user_global_config_file, guidelines_path, heartbeat_path,
        home_dir, identity_path, initialize_config, initialize_config_keeping_version,
        load_agents_md, load_agents_md_for_agent, load_boot_md, load_boot_md_for_agent,
        load_guidelines_md, load_guidelines_md_for_agent, load_heartbeat_md, load_identity,
        load_identity_for_agent, load_identity_for_agent_in, load_memory_md,
        load_memory_md_for_agent, load_memory_md_for_agent_with_source, load_soul,
        load_soul_for_agent, load_tools_md, load_tools_md_for_agent, load_user, managed_files_dir,
        memory_path, normalize_workspace_markdown_content, onboarded_sentinel_path,
        resolve_identity, resolve_identity_from_config, resolve_user_profile,
        resolve_user_profile_from_config, resubstitute_config, save_config, save_identity,
        save_identity_for_agent, save_identity_for_agent_in, save_raw_config,
        save_raw_config_checked, save_soul, save_soul_for_agent, save_user, save_user_with_mode,
        set_config_dir, set_data_dir, set_share_dir, share_dir, soul_path, tools_path,
        update_config, user_global_config_dir, user_global_config_dir_if_different, user_path,
    },
    provider_env::{
        GenericProviderEnv, env_value_with_overrides, generic_provider_api_key_from_env,
        generic_provider_env, generic_provider_env_source_for_provider, normalize_provider_name,
    },
    schema::{
        AgentIdentity, AgentMemoryWriteMode, AgentPreset, AgentRuntimeLimitSource,
        AgentRuntimeLimits, AgentsConfig, AntreConfig, AuthConfig, CacheRetention,
        CalDavAccountConfig, CalDavConfig, ChannelToolPolicyOverride, ChannelsConfig, ChatConfig,
        CodeIndexTomlConfig, CompactionConfig, CompactionMode, ContentCaptureMode, DatadogSettings,
        FeedbackSettings, GeoLocation, GroupToolPolicy, HeartbeatConfig,
        HomeAssistantAccountConfig, HomeAssistantConfig, InstrumentationConfig, LangfuseSettings,
        LearningConfig, LearningCuratorConfig, LearningReviewConfig, MemoryBackend,
        MemoryCitationsMode, MemoryProvider, MemoryReranker, MemoryScope,
        MemorySearchMergeStrategy, MemoryStyle, MessageQueueMode, ModePreset, ModesConfig,
        NgrokConfig, OpenBrowser, OtlpSettings, PresetMemoryConfig, PresetToolPolicy,
        PromptMemoryMode, ResolvedIdentity, SessionAccessPolicyConfig, SessionExportMode, Timezone,
        ToolMode, ToolPolicyConfig, ToolRegistryMode, UserProfile, UserProfileWriteMode,
        VoiceConfig, VoiceElevenLabsConfig, VoiceOpenAiConfig, VoiceSttConfig, VoiceSttProvider,
        VoiceTtsConfig, VoiceTtsProvider, VoiceWhisperConfig, VoiceWhisperLocalConfig, WireApi,
        parse_byte_size,
    },
    validate::{Diagnostic, Severity, ValidationResult},
};
