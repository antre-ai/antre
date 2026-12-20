//! Default configuration template with all options documented.
//!
//! This template is used when creating a new config file. It contains only
//! user overrides — built-in defaults live in `defaults.toml` (Antre-managed)
//! and should not be duplicated here.
//!
//! Uncommenting a built-in default here creates a local override that shadows
//! future built-in updates on upgrade.

/// Generate the default config template with a specific port.
///
/// The template is override-only: it sets the installation-specific port and
/// opts new installs into `tls.loopback_http` (older configs lack the key and
/// keep HTTPS on loopback). All other settings are commented out with
/// documentation so users can see what's available without accidentally
/// freezing defaults.
pub fn default_config_template(port: u16) -> String {
    let config_version = crate::migrate::CURRENT_VERSION;
    format!(
        r##"# Antre User Configuration
# =========================
# This file contains YOUR overrides only. Built-in defaults are in
# defaults.toml (Antre-managed, regenerated on every startup).
#
# Uncomment and modify settings to override the built-in defaults.
# Most changes apply as soon as the file is saved; Antre logs the ones that
# need a restart.
#
# ⚠️  Uncommenting a built-in default here creates a local override that
#     shadows future built-in improvements on upgrade. Only uncomment
#     settings you intentionally want to control.
#
# Environment variable substitution is supported: ${{ENV_VAR}}
# Example: api_key = "${{ANTHROPIC_API_KEY}}"

config_version = {config_version}                      # Schema version; Antre migrates older files on startup

# ══════════════════════════════════════════════════════════════════════════════
# SERVER
# ══════════════════════════════════════════════════════════════════════════════

[server]
port = {port}                           # Port number (auto-generated for this installation)
# bind = "127.0.0.1"                # Address to bind to ("0.0.0.0" for all interfaces)
# http_request_logs = false              # Enable verbose Axum HTTP request/response logs (debugging)
# ws_request_logs = false                # Enable WebSocket RPC request/response logs (debugging)
# rpc_timeout_ms = 5000                  # Web UI WebSocket RPC reply timeout (milliseconds)
# terminal_enabled = true                # Enable the terminal of the machine in Settings › Terminal
                                         # Set to false to disable the unsandboxed shell in the web UI.
                                         # NOTE: this can be re-enabled via the web UI config editor.
                                         # For hard lockdown, set ANTRE_TERMINAL_DISABLED=1 (env var
                                         # takes precedence and cannot be changed from the web UI).
# update_releases_url = "https://api.github.com/repos/antre-ai/antre/releases"  # Release feed for the update check
# external_url = "https://antre.example.com"  # Public URL when behind a reverse proxy.
                                                 # Used for WebAuthn passkey origins.
                                                 # Env var ANTRE_EXTERNAL_URL takes precedence.
# open_browser = "first-run"             # Open the web UI on start: "first-run" | "always" | "never"
                                         # Interactive desktop sessions only (never over SSH/containers/CI).

# ══════════════════════════════════════════════════════════════════════════════
# UPSTREAM PROXY
# ══════════════════════════════════════════════════════════════════════════════
# Route all outbound traffic (providers, channels, tools, OAuth) through a
# proxy. Supports http://, https://, socks5://, socks5h:// schemes.
# Authentication via URL: "http://user:pass@host:port"
# When unset, reqwest honours HTTP_PROXY / HTTPS_PROXY / ALL_PROXY env vars.

# upstream_proxy = "http://127.0.0.1:1080"

# ══════════════════════════════════════════════════════════════════════════════
# AUTHENTICATION
# ══════════════════════════════════════════════════════════════════════════════

# [auth]
# disabled = false                  # true = disable auth entirely (DANGEROUS if exposed)
                                    # When disabled, anyone with network access can use antre
# vault_enabled = true              # true = encrypt stored secrets at rest using the password vault
#                                   # Set false to keep password auth without requiring vault unlocks after restart.
# vault_provider_keys = "auto"      # Encrypt the LLM accounts added in Antre: "auto" | "always" | "never"
#                                   # auto = only when the server unseals its vault by itself at startup;
#                                   # with "always", those accounts wait for an unlock after each restart.

# ══════════════════════════════════════════════════════════════════════════════
# GRAPHQL
# ══════════════════════════════════════════════════════════════════════════════

# [graphql]
# enabled = false                   # Enable GraphQL endpoint (/graphql for HTTP + WebSocket)
                                    # Can be turned on and off in Settings › GraphQL

# ══════════════════════════════════════════════════════════════════════════════
# OPENAI-COMPATIBLE API
# ══════════════════════════════════════════════════════════════════════════════
# Serves /v1/chat/completions, /v1/responses and /v1/models so OpenAI SDKs,
# IDEs and scripts can use Antre. Each request needs an API key created in
# Settings › OpenAI-compatible API, scoped to direct model calls and/or given agents.

# [openai_api]
# enabled = false                   # Serve /v1/* (keys are still required)
# requests_per_minute = 60          # Per-key limit; 0 = no limit
# agent_timeout_secs = 600          # Abort agent-mode requests after this long
# agent_tools = "trusted"           # "trusted" (full tool set), "public" (webhook-safe tools) or "none"
# allowed_origins = []              # Browser origins allowed cross-origin; empty = CORS off

# ══════════════════════════════════════════════════════════════════════════════
# TLS / HTTPS
# ══════════════════════════════════════════════════════════════════════════════

[tls]
loopback_http = true                # Plain HTTP on loopback binds: http://localhost is a secure
                                    # context, so passkeys work with no certificate to trust.
                                    # Non-loopback binds still use HTTPS.
# enabled = true                    # Enable HTTPS (recommended)
# auto_generate = true              # Auto-generate local CA and server certificate
# public_ip = "203.0.113.10"        # Optional IP SAN for direct https://IP access
# http_redirect_port = 18790        # Optional override (default: server.port + 1)
# cert_path = "/path/to/cert.pem"   # Custom certificate file (overrides auto-gen)
# key_path = "/path/to/key.pem"     # Custom private key file
# ca_cert_path = "/path/to/ca.pem"  # CA certificate for trust instructions

# ══════════════════════════════════════════════════════════════════════════════
# AGENT IDENTITY
# ══════════════════════════════════════════════════════════════════════════════
# Customize your agent's personality. These are typically set during onboarding.

# [identity]
# name = "Antre"                   # Agent's display name
# emoji = "🦊"                      # Agent's emoji/avatar
# theme = "wise owl"                # Theme for agent personality (e.g. wise owl, chill fox)
# soul = ""                         # Freeform personality text injected into system prompt
                                    # Use this for custom instructions, tone, or behavior

# ══════════════════════════════════════════════════════════════════════════════
# USER PROFILE
# ══════════════════════════════════════════════════════════════════════════════
# Information about you. Set during onboarding.

# [user]
# name = "Your Name"                # Your name (used in conversations)
# timezone = "America/New_York"     # Your timezone (IANA format)

# ══════════════════════════════════════════════════════════════════════════════
# LLM PROVIDERS
# ══════════════════════════════════════════════════════════════════════════════
# Settings of each LLM provider, and its accounts. An account is an API key, a
# setup token or a login. Accounts come from Settings › Models and providers, from
# environment variables such as ANTHROPIC_API_KEY, or from this file. Those
# written here are read-only in the UI.
#
# Several accounts of one provider are tried in order: when one reaches its
# limit or is refused, the next one answers, before any other provider is tried.
#
# [[providers.anthropic.accounts]]
# id = "personal"                              # Lower-case name used everywhere else in this file
# label = "Personal"                           # Name shown in the UI
# api_key = "${{ANTHROPIC_API_KEY}}"
# [[providers.anthropic.accounts]]
# id = "work"
# api_key = "${{ANTHROPIC_WORK_KEY}}"
# base_url = "https://proxy.example.com"       # Endpoint of this account only
# enabled = true
#
# Each provider supports:
#   enabled   - Whether to use this provider (default: true)
#   accounts  - Its accounts (see above)
#   automatic - "rotate" (default) moves to the next account at a limit, "first" stays on the first one
#   base_url  - Override API endpoint
#   models    - Preferred models shown first (optional)
#   fetch_models - Discover models from provider API when available (default: true)
#   stream_transport - Streaming transport: "sse", "websocket", or "auto" (default: "sse")
#   alias     - Custom name for metrics labels (useful for multiple instances)
#   strict_tools - Force strict/non-strict tool schemas (default: auto-detect per provider)
#   policy    - Per-provider tool policy override (allow/deny lists)
#   model_overrides.<model_id>.context_window - Override context window for a specific model
#   probe_timeout_secs - Timeout for completion-based model probes (default: 30s).
#                        Increase for local LLM servers that load large models on first request.

# [providers]
# offered = ["local-llm", "lmstudio", "github-copilot", "openai-codex", "openai", "anthropic", "openrouter", "ollama", "moonshot", "minimax", "zai"]
                                    # Enabled providers and those shown in onboarding/picker UI ([] = enable/show all)
# show_legacy_models = true         # Show deprecated and retired models in the chat model selector (they always appear in Settings)
# allow_claude_subscription_tokens = false # Accept `claude setup-token` credentials (Anthropic ToS risk)
# external_credentials = ["codex-cli"]  # Let Antre read other tools' credentials live (~/.codex/auth.json); default: never, even when detected
# All available providers (canonical list in schema/providers.rs):
#   "anthropic", "openai", "gemini", "groq", "xai", "deepinfra",
#   "deepseek", "fireworks", "mistral", "openrouter", "cerebras", "minimax",
#   "moonshot", "zai", "zai-code", "venice", "nearai", "alibaba-coding",
#   "ollama", "lmstudio", "local-llm", "openai-codex",
#   "github-copilot", "kimi-code",
# Hosted OpenAI-compatible providers (models from /models, else the catalog):
#   "together", "sambanova", "huggingface", "nvidia", "novita", "chutes",
#   "nebius", "vercel", "requesty", "cloudflare", "baseten", "stepfun",
#   "byteplus", "tencent", "xiaomi", "longcat", "alibaba", "cohere",
#   "bedrock", "azure"
# Bedrock reads AWS_BEARER_TOKEN_BEDROCK and AWS_REGION (default us-east-1);
# Cloudflare needs CLOUDFLARE_ACCOUNT_ID; Azure needs AZURE_RESOURCE_NAME (or
# base_url) and `models = [...]` deployment names.

# ── Anthropic (Claude) ────────────────────────────────────────
# [providers.anthropic]
# enabled = true
# models = ["claude-sonnet-5-5"]              # Optional preferred models
# fetch_models = true                          # Set false to skip remote discovery
# base_url = "https://api.anthropic.com"     # API endpoint
# alias = "anthropic"                         # Custom name for metrics
# cache_retention = "short"                    # Prompt caching: "none" | "short" | "long"
# policy.deny = ["exec"]                       # Deny specific tools when using this provider
# policy.allow = []                            # Restrict to only these tools (empty = all allowed)
# For a MiniMax Anthropic-compatible endpoint, keep the `/anthropic` suffix:
# base_url = "https://api.minimax.io/anthropic" # Use https://api.minimaxi.com/anthropic for China
# models = ["MiniMax-M3.1-Flash", "MiniMax-M3"]
# alias = "minimax-anthropic"
# [providers.anthropic.model_overrides.claude-opus-4-6]
# context_window = 1_000_000                   # Provider-scoped model override
#
# Its accounts are shown above, with ANTHROPIC_API_KEY as the simplest one.
#
# A Claude subscription, with a `claude setup-token` token (or set
# ANTHROPIC_OAUTH_TOKEN). Requests then identify as Claude Code. Ignored unless
# allow_claude_subscription_tokens is set above: Anthropic's terms may not allow
# subscription tokens in third-party apps.
# [[providers.anthropic.accounts]]
# id = "max"
# setup_token = "${{ANTHROPIC_OAUTH_TOKEN}}"

# ── Logins (Codex, Copilot, Kimi Code) ────────────────────────
# Log in from the UI or with `antre auth login`. An account declared here only
# fixes its name and its place in the order.
# [[providers.openai-codex.accounts]]
# id = "work"
# oauth = true

# ── Replacing a custom provider by an account ─────────────────
# When a custom-* provider was only a second key of a known provider, delete its
# section and name it in `replaces`: conversations that used it move to the account.
# [[providers.kimi-code.accounts]]
# id = "work"
# api_key = "${{KIMI_WORK_KEY}}"
# replaces = "custom-kimi-work"
# replaces_models = {{ "kimi-k3" = "k3" }}       # Only for models that had another name there

# ── OpenAI ────────────────────────────────────────────────────
# [providers.openai]
# enabled = true
# models = ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]  # Preferred models shown first
# fetch_models = true
# stream_transport = "sse"                     # "sse" | "websocket" | "auto"
# base_url = "https://api.openai.com/v1"     # API endpoint (change for Azure, etc.)
# alias = "openai"
# [[providers.openai.accounts]]                # Or set OPENAI_API_KEY
# id = "personal"
# api_key = "${{OPENAI_API_KEY}}"

# ── MiniMax ────────────────────────────────────────────────────
# [providers.minimax]
# enabled = true
# models = ["MiniMax-M3.1-Flash", "MiniMax-M3"]
# fetch_models = false                         # MiniMax uses the static model catalog by default
# base_url = "https://api.minimax.io/v1"     # OpenAI-compatible global endpoint
# For China, use "https://api.minimaxi.com/v1".
# [[providers.minimax.accounts]]               # Or set MINIMAX_API_KEY
# id = "personal"
# api_key = "${{MINIMAX_API_KEY}}"

# ── Google Gemini ─────────────────────────────────────────────
# [providers.gemini]
# enabled = true
# models = ["gemini-3.8-flash", "gemini-4-carbon"]
# fetch_models = true
# base_url = "https://generativelanguage.googleapis.com/v1beta/openai"
# alias = "gemini"
# [[providers.gemini.accounts]]                # Or set GEMINI_API_KEY / GOOGLE_API_KEY
# id = "personal"
# api_key = "${{GEMINI_API_KEY}}"

# ── Groq ──────────────────────────────────────────────────────
# [providers.groq]
# enabled = true
# models = ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"]
# base_url = "https://api.groq.com/openai/v1"
# alias = "groq"
# [[providers.groq.accounts]]                  # Or set GROQ_API_KEY
# id = "personal"
# api_key = "${{GROQ_API_KEY}}"

# ── DeepInfra ─────────────────────────────────────────────────
# [providers.deepinfra]
# enabled = true
# models = ["meta-llama/Llama-4-Maverick-17B-128E-Instruct"]
# base_url = "https://api.deepinfra.com/v1/openai"
# alias = "deepinfra"
# [[providers.deepinfra.accounts]]             # Or set DEEPINFRA_API_KEY
# id = "personal"
# api_key = "${{DEEPINFRA_API_KEY}}"

# ── DeepSeek ──────────────────────────────────────────────────
# [providers.deepseek]
# enabled = true
# models = ["deepseek-flash", "deepseek-v4-pro"]
# base_url = "https://api.deepseek.com"
# alias = "deepseek"
# [[providers.deepseek.accounts]]              # Or set DEEPSEEK_API_KEY
# id = "personal"
# api_key = "${{DEEPSEEK_API_KEY}}"

# ── Z.AI ──────────────────────────────────────────────────────
# [providers.zai]
# enabled = true
# models = ["glm-5.3", "glm-5.3-flash", "glm-5.3-flashx"]
# base_url = "https://api.z.ai/api/paas/v4"
# For a Coding Plan use [providers.zai-code], Z_CODE_API_KEY and
# base_url = "https://api.z.ai/api/coding/paas/v4"
# [[providers.zai.accounts]]                   # Or set Z_API_KEY
# id = "personal"
# api_key = "${{Z_API_KEY}}"

# ── Fireworks ────────────────────────────────────────────────
# [providers.fireworks]
# enabled = true
# models = ["accounts/fireworks/models/kimi-k3"]
# fetch_models = true                          # Set false to skip remote discovery
# base_url = "https://api.fireworks.ai/inference/v1"
# alias = "fireworks"
# [[providers.fireworks.accounts]]             # Or set FIREWORKS_API_KEY
# id = "personal"
# api_key = "${{FIREWORKS_API_KEY}}"

# ── xAI (Grok) ────────────────────────────────────────────────
# [providers.xai]
# enabled = true
# models = ["grok-4.7"]
# base_url = "https://api.x.ai/v1"
# alias = "xai"
# [[providers.xai.accounts]]                   # Or set XAI_API_KEY
# id = "personal"
# api_key = "${{XAI_API_KEY}}"

# ── Custom OpenAI-compatible endpoint, described statically ───
# [providers.custom-my-vllm]
# base_url = "http://gpu-box:8000/v1"          # Local servers need no account
# wire_api = "anthropic"                      # Only when it speaks the Anthropic Messages API
# catalog = "static"                           # "live" (default) | "static" | "live+static"
# models_file = "/path/to/models.json"         # OpenClaw-shaped {{ "models": [...] }}
# headers = {{ "User-Agent" = "my-agent/1.0" }}  # Sent with every request
# probe_context_window = false                 # Probe windows the endpoint does not publish
# [[providers.custom-my-vllm.models]]
# id = "qwen3.8-27b"
# display_name = "Qwen 3.8 27B (box)"
# context_window = 131072
# max_output = 16384
# tools = true
# reasoning = ["low", "medium", "high"]
# kind = "chat"                                # "embedding" models stay out of chat pickers

# ── OpenRouter (multi-provider gateway) ───────────────────────
# [providers.openrouter]
# enabled = true
# models = ["anthropic/claude-sonnet-5.5"]     # Any model IDs on OpenRouter
# base_url = "https://openrouter.ai/api/v1"
# [[providers.openrouter.accounts]]            # Or set OPENROUTER_API_KEY
# id = "personal"
# api_key = "${{OPENROUTER_API_KEY}}"

# ── Moonshot (Kimi) ─────────────────────────────────────────
# [providers.moonshot]
# enabled = true
# models = ["kimi-k3.1-pro", "kimi-k3"]       # Preferred models shown first
# base_url = "https://api.moonshot.ai/v1"
# alias = "moonshot"
# [[providers.moonshot.accounts]]              # Or set MOONSHOT_API_KEY
# id = "personal"
# api_key = "${{MOONSHOT_API_KEY}}"

# ── NEAR AI Cloud ─────────────────────────────────────────────
# [providers.nearai]
# enabled = true
# models = ["z-ai/glm-5.3-flash"]            # Optional preferred models
# fetch_models = true                          # Discover models from NEAR AI Cloud
# base_url = "https://cloud-api.near.ai/v1"
# alias = "nearai"
# [[providers.nearai.accounts]]                # Or set NEARAI_API_KEY
# id = "personal"
# api_key = "${{NEARAI_API_KEY}}"

# ── Ollama ────────────────────────────────────────────────────
# [providers.ollama]
# base_url = "http://localhost:11434"
# models = ["llama3.2", "qwen2.5:7b"]         # Optional preferred models; installed models are discovered dynamically

# ── Local LLM ─────────────────────────────────────────────────
# [providers.local-llm]
# models = ["qwen2.5-coder-7b-q4_k_m"]        # Optional; configure local models in onboarding
# idle_timeout_secs = 300                      # Auto-unload local models after 5 minutes of inactivity (per-model overrides in local-llm.json)

# ══════════════════════════════════════════════════════════════════════════════
# MODEL OVERRIDES (GLOBAL)
# ══════════════════════════════════════════════════════════════════════════════
# Override context window sizes for specific models across all providers.
# Provider-scoped overrides ([providers.<name>.model_overrides.<id>]) take precedence.
#
# [models.claude-opus-4-6]
# context_window = 1_000_000                  # Override the built-in heuristic
#
# [models.glm-5-turbo]
# context_window = 200_000

# ══════════════════════════════════════════════════════════════════════════════
# MODEL CATALOG
# ══════════════════════════════════════════════════════════════════════════════
# Names, context windows, capabilities, prices and retirement dates come from
# a catalog merged from: overrides > runtime probes > live /models >
# refreshed models.dev > bundled snapshot > id heuristics.
# A refreshed catalog only describes providers you configured and never sets
# base URLs, headers or credentials. See docs: model-catalog.md.
#
# [catalog]
# refresh = true                     # false = keep the bundled snapshot (offline)
# refresh_urls = [                   # Tried in order until one is valid
#   "https://models.dev/api.json",
#   "https://raw.githubusercontent.com/clement-songis/antre/main/crates/model-catalog/data/models-dev.json.gz",
# ]
# refresh_interval_hours = 12        # Minimum hours between downloads

# ══════════════════════════════════════════════════════════════════════════════
# PUSH NOTIFICATIONS
# ══════════════════════════════════════════════════════════════════════════════
# Browsers, the PWA and desktop shells get Web Push straight from this daemon.
# Mobile apps on APNS (iOS) or FCM (Android) go through a push relay
# (antre-courier); UnifiedPush devices can use either. Every payload is
# end-to-end encrypted for the device: the relay, Apple and Google only see a
# token and an opaque blob. See docs: push-notifications.md.
#
# [push.relay]
# url = "https://push.example.org"   # Unset = relayed transports disabled
# registration_key = "..."           # Only for relays that require one

# ══════════════════════════════════════════════════════════════════════════════
# LEARNING LOOP
# ══════════════════════════════════════════════════════════════════════════════
# After conversations, a cheap model reviews the chat and proposes skill and
# memory changes; a curator ages and archives unused personal skills. Every
# change lands in an append-only ledger and can be rolled back one by one.
# See docs: learning.md.
#
# [learning]
# enabled = false                    # Opt-in
# write_approval = true              # Stage changes for review (learning.pending.*)
# model = "anthropic::claude-haiku-5-5"  # Default: catalog utility model, then the session model
#
# [learning.review]
# enabled = true                     # Review automatically after runs
# every_user_turns = 10              # ...after this many user turns since the last review
# every_tool_calls = 10              # ...or this many tool calls (0 disables a threshold)
# max_changes = 3                    # Most changes one review may propose
# skills = true                      # Propose skill patches
# memory = true                      # Propose memory notes
#
# [learning.curator]
# enabled = true
# interval_hours = 168               # Between runs; the first run waits one interval
# min_idle_hours = 2                 # Only run after this long without chat activity
# stale_after_days = 14              # Unused personal skills turn stale...
# archive_after_days = 30            # ...then get archived (restorable)
# consolidate = false                # Ask the learning model to propose merges

# ══════════════════════════════════════════════════════════════════════════════
# DELEGATION AND GOALS
# ══════════════════════════════════════════════════════════════════════════════
# Background sub-agents (spawn_agent with nonblocking) are kept in the database:
# a restart resumes them, and their result reaches the parent session even if
# it was idle. See docs: delegation.md.
#
# [delegation]
# persist = true                     # Keep tasks and transcripts across restarts
# resume_on_restart = true           # Run interrupted tasks again after a restart
# max_attempts = 3                   # Runs per task, counting the first
# keep_finished_days = 7             # Finished tasks stay listed this long
#
# /goal sets a goal the agent keeps working toward, turn after turn, until a
# check says it is met or blocked, you stop it, or the turn budget runs out.
# See docs: goals.md.
#
# [goals]
# enabled = true
# default_max_turns = 20             # Budget when /goal does not give one (default: none)
# max_turns_limit = 200              # Highest budget a goal may ask for (default: no cap)
# check_model = "anthropic::claude-haiku-5-5"  # Default: catalog utility model, then the session model
# notify_channel = true              # Tell the session's channel when a goal ends
# notify_push = true                 # Send a push notification too
# check_timeout_secs = 300           # Longest run of a goal's --check command
# check_output_chars = 4000          # Output of the --check command kept
# error_retries = 10                 # Failed turns in a row retried before the goal pauses
# error_retry_initial_secs = 30      # Wait before the first retry; doubles each time
# error_retry_max_secs = 1800        # Longest wait between retries

# Status line under the composer: a command fed Claude Code's statusLine JSON
# on stdin; each stdout line is a row. ANSI colors are shown.
# [status_line]
# command = "~/.claude/statusline.sh"
# padding = 0                        # Extra horizontal padding, in characters
# refresh_interval_secs = 10         # Also re-run on a timer (unset: only after events)
# timeout_ms = 5000                  # Longest run before it is stopped

# ══════════════════════════════════════════════════════════════════════════════
# CHAT SETTINGS
# ══════════════════════════════════════════════════════════════════════════════

# [chat.quota_wait]
# enabled = true                     # Wait for a provider quota reset and resume the run
# max_wait_hours = 6                 # Longer waits fail with the reset time instead;
#                                    # an unknown reset is retried every 15 min for as long

# [chat.delivery]
# max_attempts = 8                   # Channel send attempts before a reply is reported as failed
# initial_retry_secs = 2             # First retry delay; doubles on each attempt
# max_retry_secs = 600               # Retry delay ceiling
# attempt_timeout_secs = 30          # A send slower than this counts as failed
# retention_days = 7                 # How long delivered/failed records are kept
# announce_background_tasks = true   # Have the parent agent report unread background sub-agent results
# queued_turn_max_age_secs = 3600    # After a restart, queued messages older than this are not answered

# [chat]
# reasoning_default = "high"         # Optional: minimal, low, medium, high, xhigh (alias: extra-high), max.
                                    #   Omit for Off (current behavior); max is distinct from xhigh.
                                    #   Applies to model-less and new main sessions.
                                    #   An explicit session Off or level always wins.
# auto_title = true                   # Auto-generate session title after first exchange
# message_queue_mode = "followup"   # How to handle messages during an active agent run:
                                    #   "followup" - Queue messages, replay one-by-one after run
                                    #   "collect"  - Buffer messages, concatenate as single message
# prompt_memory_mode = "live-reload"  # How MEMORY.md reaches the prompt:
                                      #   "live-reload"            - Re-read MEMORY.md before each turn
                                      #   "frozen-at-session-start" - Freeze the first MEMORY.md snapshot per session
# workspace_file_max_chars = 32000  # Optional: per-file prompt cap for AGENTS.md / TOOLS.md before truncation.
# context_command = ""              # Optional command run before each turn; stdout is appended to prompt context.
                                    #   Runs in the active project/worktree dir when set, else the server cwd.
                                    #   Times out after 30s; stdout capped at 32,000 bytes.
# priority_models = ["claude-opus-4-5", "gpt-5.6-sol", "gemini-3-flash"]  # Optional: models to pin first in selectors

# ── Compaction ─────────────────────────────────────────────────────────────
# Strategy used to shrink a session when its context window fills up, or when
# a user invokes `/compact`. Four modes are available — pick the one that
# matches your cost/fidelity trade-off. See docs/src/compaction.md for a full
# comparison table and picking guide.
#
# Modes:
#   "structured"           (default) A model writes the summary, ahead of time. Recent messages stay.
#   "deterministic"        Zero LLM calls. Fast, free, offline.
#   "recency_preserving"   Zero LLM calls. Keeps head + tail, collapses middle.
#   "llm_replace"          Full LLM summary replacement.
#
# [chat.compaction]
# mode = "structured"                 # "structured" | "recency_preserving" | "deterministic" | "llm_replace"
# threshold_percent = 0.95            # Auto-compaction threshold (fraction of context window)
# max_context_tokens = 400000         # Also compact at this many tokens, whatever the window (0 = no ceiling)
# idle_minutes = 0                    # Compact a large conversation unused for this long, e.g. 60 (0 = never)
# idle_min_tokens = 200000            # Size from which an idle conversation is compacted (at least 100000)
# instructions = "Keep decisions, file paths and failing test names"  # What summaries must keep
# protect_head = 3                    # Leading messages kept verbatim
# protect_tail_min = 20               # Floor for tail messages kept verbatim
# tail_budget_ratio = 0.20            # Tail size as fraction of threshold × context window
# tool_prune_char_threshold = 200     # Prune tool results longer than this in middle region
# max_summary_tokens = 16000          # Output cap of a structured summary call (0 = provider default)
# show_settings_hint = true           # Append compaction mode hint to notices
# [chat.compaction.max_context_tokens_by_model]   # What /autocompact <size> writes
# "glm-5.1" = 300000

# ══════════════════════════════════════════════════════════════════════════════
# AUXILIARY MODELS
# ══════════════════════════════════════════════════════════════════════════════
# Route side tasks to cheaper/faster models while keeping the main session on a
# more capable model. Falls back to the session's primary provider when unset.
#
# [auxiliary]
# compaction = "openrouter/google/gemini-3.8-flash"        # Model for context compaction
# title_generation = "openrouter/google/gemini-3.8-flash"  # Model for session titles
# vision = "openrouter/google/gemini-3.8-flash"            # Model for vision/image tasks
# compaction_account = "work"                              # Account for compaction; default: Automatic

# ══════════════════════════════════════════════════════════════════════════════
# SUB-AGENT SPAWN PRESETS
# ══════════════════════════════════════════════════════════════════════════════
# Configure reusable presets for agents and sub-agents spawned via the
# `spawn_agent` tool.
#
# Runtime fields like `timeout_secs` and `max_iterations` apply to matching
# direct agent sessions and spawned sub-agents. Direct sessions use global
# `[tools]` values as fallbacks when a preset omits them. Spawned sub-agents
# preserve no-timeout behavior unless the preset sets `timeout_secs`.
#
# ⚠️  SCOPE: `tools.allow` / `tools.deny` under a preset do NOT filter tools
# for the main agent session. To allow/deny tools for the main session, use
# the `[tools.policy]` section further down this file.
#
# [agents]
# default_preset = "research"      # Sub-agent preset used when spawn_agent.preset is omitted
#
# Built-in agent presets (research, coder, reviewer, qa, ux, docs, coordinator)
# live in defaults.toml. Uncomment and modify below to override a preset,
# or add your own custom presets.
#
# [agents.presets.research]
# identity.name = "Researcher"
# identity.theme = "thorough, skeptical, and evidence-oriented"
# system_prompt_suffix = "..."
# description = "When spawn_agent should delegate to this preset"
# max_iterations = 16
# reasoning_effort = "high"        # minimal | low | medium | high | xhigh | max
# model = "anthropic::claude-opus-5-5"
# account = "work"                 # Account of that model's provider; default: Automatic
# compaction_model = "anthropic::claude-haiku-5-5"  # Summarizes this agent's conversations
# compaction_account = "personal"                   # Account of compaction_model
# compaction_instructions = "Keep file paths"       # What those summaries must keep
# # Optional drift-resistant per-turn controls for spawned/preset agents:
# # [agents.presets.research.tool_controls]
# # active_tools = ["classify_destination"]
# # [agents.presets.research.tool_controls.tool_choice]
# # type = "tool"  # auto | any | none | tool
# # name = "classify_destination"
#
# ── Per-agent capability boundaries ──────────────────────────────────────────
# Each agent can be scoped to specific MCP servers, sandbox policies, and skills.
# Assign agents to channels via `agent_id` in the channel account config.
#
# Example: restricted agent for kids (no MCP, no network, limited skills):
# [agents.presets.kids]
# model = "anthropic/claude-haiku-4-5-20251001"
# [agents.presets.kids.mcp]
# allow_servers = []                # No MCP tools at all
# [agents.presets.kids.sandbox]
# mode = "all"                      # Always sandbox this agent
# [agents.presets.kids.skills]
# deny = ["gaming", "social-media"] # Block specific skill categories
#
# Example: full-access agent for parents:
# [agents.presets.admin]
# [agents.presets.admin.mcp]
# allow_servers = ["github", "home-assistant", "memory"]
# [agents.presets.admin.sandbox]
# mode = "all"                      # Always sandbox this agent

# ══════════════════════════════════════════════════════════════════════════════
# SESSION MODES
# ══════════════════════════════════════════════════════════════════════════════
# Modes are temporary per-session prompt overlays selected with `/mode`.
# They do not create chat agents, do not affect sub-agent presets, and do not
# change an agent's identity or memory. Built-ins include concise, technical,
# creative, teacher, plan, build, review, research, and elevated.
#
# [modes.presets.concise]
# name = "Concise"
# description = "short direct answers"
# prompt = "Keep answers short, concrete, and caveat-light unless the user asks for detail."
#
# [modes.presets.incident]
# name = "Incident"
# description = "production incident response"
# prompt = "Prioritize impact, timeline, mitigation, rollback, logs, and clear status updates."

# ══════════════════════════════════════════════════════════════════════════════
# TOOLS
# ══════════════════════════════════════════════════════════════════════════════

# [tools]
# agent_timeout_secs = 0            # Max seconds for an agent run (0 = no limit)
# agent_max_iterations = 0          # Optional cap on LLM/tool loop iterations per run (0 or unset = no cap)
# agent_max_auto_continues = 2      # Auto-continue nudges when model stops mid-task (0 = off)
# agent_auto_continue_min_tool_calls = 3  # Min tool calls before auto-continue can trigger
# max_tool_result_bytes = 50000     # Max bytes per tool result before truncation (50KB)
# registry_mode = "full"            # "full" = all schemas every turn, "lazy" = tool_search discovery,
#                                   # "auto" = built-ins in full, MCP tools behind tool_search
# lazy_mcp_threshold = 20           # "auto": defer MCP tools above this count
# agent_loop_detector_window = 2    # Fire intervention after N identical failing tool calls in a row
#                                   # (also after 10 identical calls in a row, even successful; 0 = off)
# agent_turn_stagnation_window = 5  # Stop re-prompting after N turns with no tool call and
#                                   # near-identical text (no-progress guard; < 2 = off). Goals;
#                                   # auto-continue only if agent_max_auto_continues reaches N
# agent_turn_stagnation_similarity_percent = 90  # % similarity for two turns to count as the same
# tool_result_compaction_ratio = 75 # % of context_window before oldest tool results are compacted
# preemptive_overflow_ratio = 90    # % of context_window before hard ContextWindowExceeded error

# ── Permission mode ──────────────────────────────────────────────────────────
# What a session may do without asking, until the session picks another mode in
# the composer: "default" (ask before edits), "accept_edits", "plan"
# (read-only until you approve a plan), "auto" (a fast model reviews risky
# calls) or "bypass" (no prompts except dangerous commands).
# See docs: permission-modes.md.

# [tools]
# permission_mode = "accept_edits"

# ── Maps ─────────────────────────────────────────────────────────────────────

# [tools.maps]
# provider = "google_maps"          # "google_maps" | "apple_maps" | "openstreetmap"

# [tools.ask_user]
# timeout_secs = 900                # How long the agent waits for an ask_user answer

# ── Native filesystem tools (Read/Write/Edit/MultiEdit/Glob/Grep) ─────────────
# All fields are optional. Defaults are conservative — the fs tools work
# out of the box with no configuration.

# [tools.fs]
# workspace_root = "/home/user/projects/my-app"  # Default search root for Glob/Grep
# allow_paths = []                  # Absolute path globs the fs tools are allowed to access
# deny_paths = []                   # Absolute path globs the fs tools must refuse
# track_reads = false               # Record per-session Read history
# must_read_before_write = false    # Refuse Write/Edit targeting unread files (needs track_reads)
# require_approval = true           # Pause Write/Edit for operator approval
# max_read_bytes = 10485760         # Max bytes per Read (10 MB)
# binary_policy = "reject"          # "reject" or "base64"
# respect_gitignore = true          # Skip .gitignored files in Glob/Grep
# checkpoint_before_mutation = false # Snapshot files before Write/Edit

# ── Command Execution ─────────────────────────────────────────────────────────

# [tools.exec]
# default_timeout_secs = 30         # Default timeout for commands
# max_output_bytes = 204800         # Max command output bytes (200KB)
# approval_mode = "on-miss"         # "always" | "on-miss" | "never"
# security_level = "allowlist"      # "permissive" | "allowlist" | "strict"
# allowlist = []                    # Commands run without asking; "Always allow" adds here. Example: ["git *", "npm run build"]
# host = "local"                    # "local" | "node" | "ssh"
# node = "mac-mini"                 # Default node when host = "node"
# ssh_target = "deploy@box"         # SSH target when host = "ssh"
# shell = "auto"                    # Shell for commands, hooks and context_command:
                                    # "auto" (sh on Unix; pwsh if installed on Windows,
                                    # else powershell.exe) | "sh" | "pwsh" | "powershell"

# ── Sandbox Configuration ─────────────────────────────────────────────────────
# Commands run inside isolated containers for security.

# [tools.exec.sandbox]
# mode = "all"                      # "off" | "non-main" | "all" (recommended)
# scope = "session"                 # "command" | "session" (recommended) | "global"
# workspace_mount = "ro"            # "ro" | "rw" | "none"
# managed_files_mount = "ro"        # Managed Files: "ro" | "rw" | "none"
# home_persistence = "shared"       # "off" | "session" | "shared"
# backend = "auto"                  # "auto" | "docker" | "podman" | "apple-container" | "os" | "seatbelt" | "bubblewrap" | "wsl" | "appcontainer" | "restricted-host" | "wasm"
                                    # "auto": containers if available, else the OS sandbox
                                    # (Seatbelt on macOS, bubblewrap on Linux, bubblewrap in
                                    # WSL 2 or else an AppContainer on Windows), else
                                    # restricted-host
# os_read_paths = []                # Extra host paths readable in the OS sandbox
# os_write_paths = []               # Extra host paths writable in the OS sandbox
# no_network = true                 # Disable network access in sandbox
# proxy_port = 18791                # Trusted-network egress proxy port (default: ephemeral, picked at startup)
# image = "custom-image:tag"        # Custom Docker image (default: auto-built)
# packages = [...]                  # Packages installed in sandbox containers
# host_data_dir = "/host/antre-data" # Host path for Antre data when running Antre inside Docker
# gpus = "all"                      # GPU passthrough: "all", "device=0", "device=0,1"
                                    # (Docker/Podman only, ignored for other backends)
# allow_host_podman = false         # DANGEROUS, Linux only: host API removes sandbox boundary
# allow_nested_podman = false       # DANGEROUS: privileged nested Podman sandbox
                                    # Both require backend = "podman" and are mutually exclusive

# [tools.exec.sandbox.resource_limits]
# memory_limit = "512M"             # Memory limit (e.g., "512M", "1G")
# cpu_quota = 0.5                   # CPU quota as fraction
# pids_max = 100                    # Maximum number of processes

# ── Tool Policy ───────────────────────────────────────────────────────────────
# Control which tools the agent can use. Policies are layered (later wins for
# allow, deny always accumulates across layers):
#
#   1. Global        — [tools.policy]
#   2. Per-provider  — [providers.<name>.policy]
#   3. Per-agent     — [agents.presets.<id>.tools]
#   4. Per-channel   — [channels.<type>.<account>.tools.groups.<chat_type>]
#   5. Per-sender    — [...groups.<chat_type>.by_sender.<sender_id>]
#   6. Sandbox       — [tools.exec.sandbox.tools_policy]

# [tools.policy]
# allow = []                        # Tools to always allow (e.g., ["exec", "web_fetch"])
# deny = []                         # Tools to always deny (e.g., ["browser"])

# ── Web Search ────────────────────────────────────────────────────────────────

# [tools.web.search]
# enabled = true                    # Enable web search tool
# provider = "brave"                # "brave", "perplexity", "keenable", "firecrawl", "ollama",
#                                   # or a model's own search: "anthropic", "openai", "gemini"
# max_results = 5                   # Number of results to return (1-10)
# timeout_seconds = 30              # HTTP request timeout
# cache_ttl_minutes = 15            # Cache results (0 = no cache)
# duckduckgo_fallback = false       # Enable DDG fallback without API keys
# api_key = "..."                   # Brave API key (or set BRAVE_API_KEY env var)
#                                   # Keenable works without a key; KEENABLE_API_KEY raises limits
#                                   # Ollama uses an ollama.com key (OLLAMA_API_KEY)

# [tools.web.search.perplexity]
# api_key = "..."                   # Or set PERPLEXITY_API_KEY env var
#                                   # Direct pplx- keys use the Search API (POST /search)
# model = "perplexity/sonar-pro"    # Only for OpenRouter/proxy keys (chat completions)

# [tools.web.search.native]         # provider = "anthropic", "openai" or "gemini"
#                                   # Uses the accounts of that LLM provider
# model = "claude-haiku-5-5"        # Default: a catalog model flagged web_search, cheapest pick first
# base_url = "..."                  # Override the provider's base URL for searches

# ── Web Fetch ─────────────────────────────────────────────────────────────────

# [tools.web.fetch]
# enabled = true                    # Enable web fetch tool
# max_chars = 50000                 # Max characters to return
# timeout_seconds = 30              # HTTP request timeout
# cache_ttl_minutes = 15            # Cache fetched pages (0 = no cache)
# max_redirects = 3                 # Maximum HTTP redirects
# readability = true                # Use readability extraction for HTML
# ssrf_allowlist = ["172.22.0.0/16"] # CIDR ranges exempt from SSRF blocking

# ── Firecrawl (API-based web scraping) ────────────────────────────────────────

# [tools.web.firecrawl]
# enabled = false
# api_key = "fc-..."                # Or set FIRECRAWL_API_KEY env var
# base_url = "https://api.firecrawl.dev"

# ── Browser Automation ────────────────────────────────────────────────────────

# [tools.browser]
# enabled = true                    # Enable browser tool
# headless = true                   # Run without visible window
# viewport_width = 2560             # Default viewport width in pixels
# viewport_height = 1440            # Default viewport height
# device_scale_factor = 2.0         # HiDPI/Retina scaling
# max_instances = 3                 # Maximum concurrent browser instances
# idle_timeout_secs = 300           # Close idle browsers after this many seconds
# screenshot_each_step = false      # Set true to auto-capture a screenshot after each action, incl. failures (per-step timeline)
# sandbox = false                   # Run browser in container for isolation
# allowed_domains = []              # Domain restrictions (empty = all allowed)
# chrome_path = "/path/to/chrome"   # Custom Chrome binary path
# obscura_path = "/path/to/obscura" # Custom Obscura binary path for browser = "obscura"
# obscura_stealth = true             # Pass --stealth (full TLS mode needs a stealth build)
# lightpanda_path = "/path/to/lightpanda" # Custom Lightpanda binary path for browser = "lightpanda"
# sandbox_image = "docker.io/browserless/chrome" # Default Browserless v1 image
# browserless_api_version = "v1"    # Must match the Browserless image API
# Browserless v2 example: set sandbox_image = "ghcr.io/browserless/chromium:v2.56.0"
# and browserless_api_version = "v2" together.

# ── Emulator and Desktop Previews ─────────────────────────────────────────────
# Off until enabled: they let the web UI and the agent see and drive programs
# on this machine. See docs/src/previews.md for the security model.

# [tools.emulators]
# enabled = false                   # Emulators pane and `emulator` tool
# android = true                    # Android emulators/devices seen by adb
# ios = true                        # iOS Simulators (macOS)
# adb_path = "/path/to/adb"         # Default: Android SDK, then PATH
# emulator_path = "/path/to/emulator" # Default: next to adb in the SDK
# idb_path = "/path/to/idb"         # iOS Simulator input (without it: watch only)
# frame_interval_ms = 250           # Pause between live-view frames
# allow_sandboxed_sessions = false  # Let container-sandboxed sessions use the tool

# [tools.desktop]
# enabled = false                   # Desktop pane and `desktop` tool (macOS, Windows)
# apps = ["Simulator"]              # Apps whose windows may be shown ("*" = all)
# allow_input = false               # Let full-access users and the agent click and type
# frame_interval_ms = 200
# allow_sandboxed_sessions = false

# ══════════════════════════════════════════════════════════════════════════════
# SKILLS
# ══════════════════════════════════════════════════════════════════════════════

# [skills]
# enabled = true                    # Enable skills system
# search_paths = []                 # Additional directories to search for skills
# auto_load = []                    # Skills to always load
# disabled_bundled_categories = []   # Bundled skill categories to disable
# disabled_bundled_skills = []       # Individual bundled skills to disable by name

# ══════════════════════════════════════════════════════════════════════════════
# MCP SERVERS
# ══════════════════════════════════════════════════════════════════════════════
# Model Context Protocol servers provide additional tools and capabilities.
# See https://modelcontextprotocol.io for available servers.
# Servers added from the web UI or `antre import` live in
# ~/.antre/mcp-servers.toml under [servers.<name>], with the same fields.

# [mcp]
# request_timeout_secs = 30         # Default timeout for MCP requests
# elicitation_timeout_secs = 300    # How long a server question waits for an answer
# apps_enabled = false              # Advertise MCP Apps (ui:// resources); no renderer yet

# [mcp.servers.server-name]
# command = "npx"                   # Command to run (for stdio transport)
# args = ["-y", "@package/name"]    # Command arguments
# env = {{ KEY = "value" }}           # Environment variables
# transport = "stdio"               # "stdio" | "sse" | "streamable-http"
# Tool approval policy:
#   "read-only" (default) read-only tools run, others ask; "always allow" is remembered per tool
#   "remember"            every tool asks until "always allow" is chosen for it
#   "ask"                 every call asks, nothing is remembered
#   "trusted"             allow everything
#   "untrusted"           every call asks, results flagged, no sampling/elicitation/roots
# trust = "read-only"
# always_allow = ["search"]         # Tools approved with "always allow" (filled in for you)

# [mcp.servers.server-name.sampling] # Let the server ask the session's model
# enabled = false
# max_tokens_per_request = 1024
# max_requests_per_session = 20
# max_tokens_per_session = 50000
# model = "anthropic/claude-haiku-4-5" # Optional model override

# [mcp.servers.server-name.oauth]
# client_id = "your-client-id"       # Manual OAuth client ID
# client_secret = "your-secret"      # Optional secret for token exchange
# auth_url = "https://auth.example.com/authorize"
# token_url = "https://auth.example.com/token"
# scopes = ["mcp:read"]

# ══════════════════════════════════════════════════════════════════════════════
# DESIGN CANVAS
# ══════════════════════════════════════════════════════════════════════════════
#
# Design artifacts (data_dir/designs/<id>/) are served in sandboxed frames with
# a strict CSP: no network access, no forms, no top navigation, scripts only
# inline or from the vendored /_vendor/ set. They are served on the app port
# under /_render/, and the web UI moves them to a separate render origin (its
# own port, same TLS certificate) when it can reach it. See docs/src/canvas.md.

# [canvas]
# enabled = true                    # Design tools, canvas.* API, render origin
# separate_origin = "auto"          # "auto": use the render port when reachable; "off": app port only
# bind = "127.0.0.1"                # Render origin address (default: server.bind)
# port = 18790                      # Render origin port (default: free port at startup)
# public_url = "https://designs.example.com"  # When behind a proxy or own hostname
# token_ttl_secs = 3600             # Lifetime of signed preview links
# script_sources = []               # Extra https:// origins for script-src (opt-in CDN)
# allow_eval = false                # Allow eval/new Function (in-browser JSX)
# max_file_bytes = 10485760         # Largest file served or exported
# render_sandbox = false            # Render PNG/PDF in a browser container
# render_timeout_secs = 30          # Timeout of one PNG/PDF render
# seed_design_systems = true        # Seed starter design-system skills

# ══════════════════════════════════════════════════════════════════════════════
# METRICS
# ══════════════════════════════════════════════════════════════════════════════

# [metrics]
# enabled = true                    # Enable metrics collection
# prometheus_endpoint = true        # Expose /metrics endpoint

# ══════════════════════════════════════════════════════════════════════════════
# INSTRUMENTATION (Langfuse / OpenTelemetry / Datadog)
# ══════════════════════════════════════════════════════════════════════════════
#
# Exports completed agent runs — LLM calls, tool calls and retrievals — to an
# external backend. Observations are immutable and sent once, after completion.
# Disabled by default: enabling it sends conversation data to a third party.
# See docs/src/instrumentation.md.
#
# Backends deliberately receive different data. Langfuse gets the full
# conversation, token usage and session context for LLM observability and cost
# inference. Prompt Management, datasets, evaluators and media uploads are not
# integrated. OTLP and Datadog receive operational shape only.

# [instrumentation]
# enabled = false                   # Master switch, gates every backend
# environment = "production"        # Reported to every backend
# sample_rate = 1.0                 # Fraction of turns traced (0.0-1.0)
# redact = ["customer_ref"]         # Extra keys to redact; extends the defaults
# queue_capacity = 10000            # Must be nonzero; full queues drop events
# flush_interval_ms = 5000          # Must be nonzero
# max_batch_bytes = 3000000         # Must be nonzero

# [instrumentation.langfuse]
# enabled = false
# host = "https://cloud.langfuse.com"   # Or a self-hosted URL
# public_key = "pk-lf-..."
# Prefer ANTRE_INSTRUMENTATION__LANGFUSE__SECRET_KEY in the process environment.
# A secret_key config value is also accepted.
# capture_input = true              # Turn and LLM inputs
# capture_output = true             # Turn and LLM outputs
# capture_tool_io = true            # Tool arguments and results
# timeout_secs = 10                 # Must be nonzero

# [instrumentation.otlp]            # Grafana Tempo/Alloy, Honeycomb, a collector
# enabled = false
# endpoint = "http://localhost:4318/v1/traces"
# content = "metadata_only"         # "full" | "metadata_only" | "none"
# emit_user_id = false              # High-cardinality in an APM index
# timeout_secs = 10                 # Must be nonzero

# [instrumentation.datadog]         # Via the Datadog Agent's OTLP intake
# enabled = false
# endpoint = "http://localhost:4318/v1/traces"
# service = "antre"
# content = "metadata_only"
# timeout_secs = 10                 # Must be nonzero

# Reaction feedback. A thumbs up/down on a reply in Telegram, Discord or Slack
# becomes a BOOLEAN "user-feedback" score through Langfuse's dedicated Scores
# API. Score creates/replacements and deletions retain queue order. Lists accept
# raw emoji or shortcodes; empty means the built-in vocabulary.
# [instrumentation.feedback]
# enabled = true
# positive = ["\U0001F44D", "+1", "thumbsup"]
# negative = ["\U0001F44E", "-1", "thumbsdown"]
# link_retention_days = 30          # How long a reply stays attributable

# ══════════════════════════════════════════════════════════════════════════════
# CRON
# ══════════════════════════════════════════════════════════════════════════════

# [cron]
# rate_limit_max = 10
# rate_limit_window_secs = 60
# session_retention_days = 7

# ══════════════════════════════════════════════════════════════════════════════
# HEARTBEAT
# ══════════════════════════════════════════════════════════════════════════════

# [heartbeat]
# enabled = true                    # Enable periodic heartbeats
# every = "30m"                     # Interval (e.g., "30m", "1h", "6h")
# model = "anthropic::claude-haiku-5-5"
# account = "personal"              # Account of that model's provider; default: Automatic
# ack_max_chars = 300               # Max characters for acknowledgment reply
# deliver = false                   # Deliver heartbeat replies to a channel
# sandbox_enabled = true            # Run heartbeat commands in sandbox
# wake_cooldown = "5m"              # Min duration between exec-triggered heartbeat wakes (0 to disable)

# [heartbeat.active_hours]
# start = "08:00"
# end = "24:00"
# timezone = "local"                # "local" or IANA name like "Europe/Paris"

# ══════════════════════════════════════════════════════════════════════════════
# FAILOVER
# ══════════════════════════════════════════════════════════════════════════════

# [failover]
# enabled = true                    # Enable automatic failover
# exact_model = false               # When true, user-selected models are exact — no fallback
# Models tried in order when the chosen one fails. Name an account to use that
# one only; a plain model name uses Automatic.
# fallback_models = [
#   "openai::gpt-5.6-sol",
#   {{ model = "anthropic::claude-sonnet-5-5", account = "work" }},
# ]

# ══════════════════════════════════════════════════════════════════════════════
# VOICE
# ══════════════════════════════════════════════════════════════════════════════

# [voice.tts]
# enabled = true
# provider = "openai"                   # Omit to auto-select the first configured provider
# fallback = ["google", "piper"]        # Tried in order when the active provider fails
#                                       # (empty = every other configured provider)
# providers = []                        # UI allowlist (empty = show all)

# Voice personas — named voice identities injected into TTS calls.
# Personas are managed via the web UI (Settings › Voice › Personas)
# and stored in the database. Example via TOML for reference:
#
# Configure personas in the web UI, or use the RPC API:
#   voice.personas.create  — create a new persona
#   voice.personas.list    — list all personas
#   voice.personas.set_active — activate a persona
#
# Providers that support instructions (OpenAI gpt-4o-mini-tts) will receive
# the persona's profile/style/accent as voice direction. Other providers
# use the persona's provider-specific bindings (voice_id, model overrides).

# [voice.stt]
# enabled = true
# provider = "google"                   # Omit to auto-select the first configured provider
# fallback = ["whisper"]                # Tried in order when the active provider fails
# providers = []                        # UI allowlist (empty = show all)
# streaming = true                      # Live transcription when the provider supports it
# max_stream_seconds = 300              # Hard cap per live transcription stream

# [voice.stt.whisper]
# realtime_model = "gpt-live-transcribe"  # OpenAI Realtime API model for live transcription

# [voice.stt.whisper_local]
# endpoint = "http://localhost:8080"    # OpenAI-compatible transcription server
# model = "whisper-large-v3"            # Model name (server-specific)
# language = "en"                       # Optional ISO 639-1 hint

# [voice.stt.gemini]
# api_key = "..."                       # Or GEMINI_API_KEY / GOOGLE_API_KEY / the gemini account
# model = "gemini-3.5-transcribe"       # Gemini's dedicated transcription model
# realtime_model = "gemini-3.5-transcribe-live"  # Live API model for live transcription
# language = "fr-FR"                    # Optional BCP-47 hint, auto-detected when unset

# ══════════════════════════════════════════════════════════════════════════════
# NGROK
# ══════════════════════════════════════════════════════════════════════════════

# [ngrok]
# enabled = false
# authtoken = "${{NGROK_AUTHTOKEN}}"
# domain = "team-gateway.ngrok.app"

# [cloudflare_tunnel]
# enabled = false
# token = "${{CLOUDFLARE_TUNNEL_TOKEN}}"
# hostname = "antre.example.com"       # Optional public hostname for display/passkeys

# ══════════════════════════════════════════════════════════════════════════════
# TAILSCALE
# ══════════════════════════════════════════════════════════════════════════════

# [tailscale]
# mode = "off"                      # "off" | "serve" | "funnel"
# reset_on_exit = true

# [netbird]
# mode = "off"                      # "off" | "serve" (private mesh only)

# ══════════════════════════════════════════════════════════════════════════════
# MEMORY / EMBEDDINGS
# ══════════════════════════════════════════════════════════════════════════════

# [memory]
# style = "hybrid"                  # "hybrid" | "prompt-only" | "search-only" | "off"
# agent_write_mode = "hybrid"       # "hybrid" | "prompt-only" | "search-only" | "off"
# backend = "builtin"               # "builtin" | "qmd" | "zvec"
# provider = "auto"                 # "local" | "ollama" | "openai" | "custom"
# db_path = "memory.zvec"           # Zvec collection directory (only when backend = "zvec")
# vector_weight = 0.7               # Weight for vector similarity in hybrid search
# keyword_weight = 0.3              # Weight for keyword/FTS similarity in hybrid search
# llm_reranking = false             # Rerank search results with a chat model
# reranker = "cohere"               # "llm" | "cohere" | "jina" | "voyage" | "custom" (overrides llm_reranking)
# rerank_model = "rerank-v5.0-fast" # Default: the catalog's rerank pick (llm: first chat model, or "provider::model")
# rerank_base_url = "http://127.0.0.1:8080/v1" # Required for "custom" (llama.cpp / vLLM /rerank)
# rerank_api_key = "..."            # Or COHERE_API_KEY / JINA_API_KEY / VOYAGE_API_KEY

# ══════════════════════════════════════════════════════════════════════════════
# PHONE (Telephony Providers)
# ══════════════════════════════════════════════════════════════════════════════
# Configure telephony providers for making and receiving phone calls.
# Provider credentials are stored securely via the web UI (Settings › Phone).

# [phone]
# enabled = false                           # Enable phone calls globally
# provider = "twilio"                       # Active provider
# inbound_policy = "disabled"               # disabled | allowlist | open
# allowlist = []                            # Allowed inbound callers (E.164)
# max_duration_secs = 3600                  # Max call duration (1 hour)

# [phone.twilio]
# from_number = "+15551234567"              # Your Twilio phone number (E.164)
# webhook_url = "https://your-domain.com"   # Public URL for Twilio callbacks

# [phone.telnyx]
# from_number = "+15551234567"              # Your Telnyx phone number (E.164)
# webhook_url = "https://your-domain.com"   # Public URL for Telnyx callbacks

# [phone.plivo]
# from_number = "+15551234567"              # Your Plivo phone number (E.164)
# webhook_url = "https://your-domain.com"   # Public URL for Plivo callbacks

# ══════════════════════════════════════════════════════════════════════════════
# MODS
# ══════════════════════════════════════════════════════════════════════════════
# Mods are WASM components with a antre-mod.toml manifest. Installs never
# grant capabilities: a person approves each capability set (consent hash),
# and an update that asks for more waits for approval. Installed mods live in
# <data_dir>/mods/. See docs/src/mods.md.

[mods]
# enabled = true                    # Load installed mods and expose mods.* / /api/mods
# fuel = 50000000                   # Fuel per call (roughly WASM instructions)
# memory_mb = 32                    # Memory limit per call
# timeout_ms = 10000                # Wall-clock limit per call
# epoch_interval_ms = 50            # Tick used to enforce timeout_ms
# max_output_kb = 1024              # Largest string a mod may return per call
# pin_shell_hooks = true            # Shell hooks that change or appear later need approval

# [mods.registry]                   # Signed mods (index and archives are always verified)
# enabled = true
# url = "https://antre-ai.github.io/mods"   # https only; a mirror serves the same signed files

# ══════════════════════════════════════════════════════════════════════════════
# EXTERNAL AGENTS
# ══════════════════════════════════════════════════════════════════════════════
# Connect Antre chat sessions to external CLI coding agents.
# Codex and ACP use persistent JSON-RPC sessions; Claude Code uses print-mode
# resume when the CLI returns a session_id.
# Antre acts as orchestrator; the CLI agent owns its own context window.

[external_agents]
# enabled = true                    # Auto-detect installed external agents for chat session selection
# Set enabled = false to opt out of all external-agent discovery.
# Default detection trusts Antre' PATH. Use absolute binary paths below when
# you want to pin which executable Antre may launch after a user selects it.

# Per-agent configuration (key = agent kind)
# [external_agents.agents.claude-code]
# binary = "claude"                 # Override binary path (default: look up on $PATH)
# args = ["-p", "--output-format", "json"]
# models = ["claude-opus-4-8", "claude-sonnet-4-6"] # Optional model choices shown in /model
# efforts = ["high", "xhigh"]       # Optional effort choices shown in /model
# working_dir = "."                 # Override working directory
# timeout_secs = 300                # Session timeout
# use_tmux = false                  # Force tmux backend (vs direct PTY)
# [external_agents.agents.claude-code.env]
# ANTHROPIC_API_KEY = "sk-..."      # Extra env vars for this agent

# [external_agents.agents.codex]
# binary = "codex"
# args = ["app-server"]
# models = ["gpt-6.2-sol", "gpt-6.2-astra"]
# efforts = ["medium", "high", "xhigh", "max"]

# Generic manual ACP server for advanced/custom CLIs not listed below.
# If Antre is missing a named default for an ACP agent, check the official
# catalog for the agent's current launch command and configure it here:
# https://agentclientprotocol.com/get-started/agents
# [external_agents.agents.acp]
# binary = "/path/to/acp-agent"
# args = ["--stdio"]

# Named ACP agents are auto-detected by default when their binaries are on PATH.
# Add entries only to override binary paths, args, env, working_dir, or timeout.
# [external_agents.agents.acp-copilot]
# binary = "copilot"
# args = ["--acp"]

# [external_agents.agents.acp-codex]
# binary = "codex-acp"              # Zed Codex ACP adapter
# args = []

# Claude ACP uses the adapter at https://github.com/agentclientprotocol/claude-agent-acp
# Plain `claude` is not an ACP server; install @agentclientprotocol/claude-agent-acp
# and ensure `claude-agent-acp` is on PATH or use an absolute binary path here.
# [external_agents.agents.acp-claude]
# binary = "claude-agent-acp"
# args = []

# [external_agents.agents.acp-pi]
# binary = "pi-acp"
# args = []

# [external_agents.agents.acp-opencode]
# binary = "opencode"
# args = ["acp"]

# [external_agents.agents.acp-gemini]
# binary = "gemini"
# args = ["--experimental-acp"]

# [external_agents.agents.acp-augment]
# binary = "auggie"
# args = ["--acp"]

# [external_agents.agents.acp-kiro]
# binary = "kiro-cli"
# args = ["acp"]

# [external_agents.agents.acp-openclaw]
# binary = "openclaw"
# args = ["acp"]

# [external_agents.agents.acp-openhands]
# binary = "openhands"
# args = ["acp"]

# [external_agents.agents.acp-kimi]
# binary = "kimi"
# args = ["acp"]

# [external_agents.agents.acp-minimax-code]
# binary = "mcode"
# args = ["acp"]

# [external_agents.agents.acp-stakpak]
# binary = "stakpak"
# args = ["acp"]

# [external_agents.agents.acp-fast-agent]
# binary = "fast-agent-acp"
# args = []

# Cursor also supports ACP with `agent acp`, but `agent` is too generic to
# auto-detect safely. Configure it manually via the generic ACP entry if needed.
# [external_agents.agents.acp]
# binary = "/absolute/path/to/cursor/agent"
# args = ["acp"]

# [external_agents.agents.opencode]
# binary = "opencode"
# use_tmux = true                   # opencode requires tmux (TUI app)

# Any other ACP agent, by its launch command (key = id used by sessions).
# The Agents page adds and removes these entries for you.
# [external_agents.custom.my-agent]
# name = "My agent"
# command = "/usr/local/bin/my-agent"
# args = ["--acp"]
# working_dir = "~/code"
# [external_agents.custom.my-agent.env]
# MY_AGENT_TOKEN = "..."

# ══════════════════════════════════════════════════════════════════════════════
# CHANNELS
# ══════════════════════════════════════════════════════════════════════════════
# External messaging integrations.
# Note: channels added in the web UI are stored in data_dir()/antre.db,
# not in this file. Keep channel config here only for manual TOML management.

# [channels]
# offered = ["telegram", "whatsapp", "msteams", "discord", "slack", "matrix", "nostr", "signal"]

# Example Telegram account.
# [channels.telegram.my-bot]
# token = "123456:..."
# dm_policy = "allowlist"
# allowlist = []
# group_policy = "allowlist"
# group_allowlist = []
# untrusted_audience = "public" # "trusted" makes MCP and other trusted-audience tools eligible.
# untrusted_tools = "deny_all"  # "policy" lets configured policy layers decide.
# MCP needs both opt-ins; they apply account-wide, including guest DMs.
# Restrict group/DM access and tool policies before enabling them.

# Example WhatsApp account. Pair the account by scanning the QR code after startup.
# [channels.whatsapp.my-bot]
# push_name = "Antre"        # Falls back to [identity] name, then "Antre".
# dm_policy = "allowlist"
# allowlist = []

# Example Slack account. api_base_url defaults to Slack; set it only for
# Slack-compatible proxies, mock servers, or gateways.
# [channels.slack.my-bot]
# bot_token = "xoxb-..."
# app_token = "xapp-..."
# api_base_url = "https://slack.com/api"
# dm_policy = "allowlist"
# allowlist = []
# operators = []             # Exact sender IDs allowed to run privileged commands; empty means nobody.
# untrusted_audience = "public" # "trusted" makes MCP and other trusted-audience tools eligible.
# untrusted_tools = "deny_all"  # "policy" lets configured policy layers decide.
# thread_replies = true
# stream_mode = "edit_in_place" # use "native" for Slack live text and tool task cards
# ack_reactions = true       # 👀 on receipt, phase emoji while working, ✅/❌ on completion
# reaction_triggers = false  # route user reactions into the agent (react ✅ to approve)
# rich_blocks = false        # render replies as Block Kit blocks (fallback to plain text)
# otp_self_approval = true
# otp_cooldown_secs = 300

# Example Microsoft Teams account.
# [channels.msteams.my-bot]
# app_id = "00000000-0000-0000-0000-000000000000"
# app_password = "..."
# dm_policy = "allowlist"
# allowlist = []
# operators = []             # Exact sender IDs; no allowlist fallback.
# otp_self_approval = true
# otp_cooldown_secs = 300

# Example Nostr account. Handles NIP-04/NIP-59 encrypted DMs and, when `groups`
# is set, NIP-29 group chat on Buzz-style relays (https://github.com/block/buzz).
# [channels.nostr.my-bot]
# secret_key = "nsec1..."
# relays = ["wss://relay.damus.io", "wss://relay.nostr.band", "wss://nos.lol"]
# dm_policy = "allowlist"
# allowed_pubkeys = ["npub1..."]
# # Buzz / NIP-29 group chat: the `h`-tag group ids the bot joins. Requires a
# # relay that supports NIP-29 + NIP-42 (Buzz relays do). Empty = DM-only.
# # This list is also the allowlist — messages for any other group are dropped.
# groups = ["buzz-general"]
# group_mention_mode = "mention"  # mention (p-tagged only) | always | none (receive-only)
# # Dialect for bot-initiated group messages. Both kinds are always read and
# # replies mirror the message they answer; set buzz_v2 on a Buzz relay.
# group_message_kind = "nip29"    # nip29 (kind:9) | buzz_v2 (kind:40002)
# group_ack_reactions = true      # 👀 on receipt, phase glyphs, ✅/❌ at the end (NIP-25)

# See docs or defaults.toml for full channel configuration examples
# (WhatsApp, Telegram, Teams, Discord, Slack, Matrix, Nostr, Signal).

# ══════════════════════════════════════════════════════════════════════════════
# HOOKS
# ══════════════════════════════════════════════════════════════════════════════

# [hooks]
# [[hooks.hooks]]
# name = "my-hook"
# command = "/path/to/handler.sh"
# events = ["PreToolUse", "PostToolUse"]   # Claude Code hook names
# timeout = 10

# ══════════════════════════════════════════════════════════════════════════════
# ENVIRONMENT VARIABLES
# ══════════════════════════════════════════════════════════════════════════════
# Variables injected into the Antre process at startup.

# [env]
# BRAVE_API_KEY = "..."
# OPENROUTER_API_KEY = "sk-or-..."
"##
    )
}
