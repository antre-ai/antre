<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/antre-mark-on-dark.svg">
  <img src="assets/brand/antre-mark-on-light.svg" alt="Antre" width="64" height="64">
</picture>

# Antre — A secure persistent personal agent server in Rust

One binary — sandboxed, secure, yours.

[![CI](https://github.com/antre-ai/antre/actions/workflows/ci.yml/badge.svg)](https://github.com/antre-ai/antre/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/antre-ai/antre/graph/badge.svg)](https://codecov.io/gh/antre-ai/antre)
[![CodSpeed](https://img.shields.io/endpoint?url=https://codspeed.io/badge.json&style=flat&label=CodSpeed)](https://codspeed.io/antre-ai/antre)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/Rust-1.91%2B-orange.svg)](https://www.rust-lang.org)
[![Discord](https://img.shields.io/discord/1469505370169933837?color=5865F2&label=Discord&logo=discord&logoColor=white)](https://discord.gg/XnmrepsXp5)

[Installation](#installation) • [Comparison](#comparison) • [Architecture](#architecture--crate-map) • [Security](#security) • [Features](#features) • [How It Works](#how-it-works) • [Contributing](CONTRIBUTING.md)

</div>

---

> **Antre is a fork of [Moltis](https://github.com/moltis-org/moltis) by Fabien Penso.** <!-- rebrand:keep -->
> The lineage runs OpenClaw (the claw), Moltis (the molt), Antre (the lair: a self-hosted home for your agent). <!-- rebrand:keep -->
> Existing Moltis installs migrate on first start, see [Migrating from Moltis](docs/src/legacy-migration.md). <!-- rebrand:keep -->
> Antre has published nothing yet: the `antre-ai` releases, packages and images behind the commands below do not exist yet, so build from source or use the Nix flake (`nix run github:clement-songis/antre`). <!-- rebrand:keep -->

**Secure by design** — Your keys never leave your machine. Every command runs in a sandboxed container, never on your host.

**Your hardware** — Runs on a Mac Mini, a Raspberry Pi, or any server you own. One Rust binary, no Node.js, no npm, no runtime.

**Full-featured** — Voice, memory, cross-session recall, automatic edit checkpoints, scheduling, Telegram, Signal, Discord, browser automation, MCP servers, SSH or node-backed remote exec, managed deploy keys with host pinning in the web UI, a live Settings › Tools inventory, Cursor-compatible project context, and context-file threat scanning — all built-in. No plugin marketplace to get supply-chain attacked through.

**Auditable** — The agent runner and model interface fit in ~7.5K lines, with providers in ~19K more. The Rust workspace is ~270K lines across 59 modular crates you can audit independently, with 470+ Rust files containing tests. Unsafe code is isolated to FFI and precompiled runtime boundaries, not the core agent loop.

## Installation

```bash
# One-liner install script (macOS / Linux)
curl -fsSL https://antre-ai.github.io/install.sh | sh

# Windows (PowerShell)
irm https://raw.githubusercontent.com/antre-ai/antre/main/install.ps1 | iex

# macOS / Linux via Homebrew
brew install antre-ai/tap/antre

# Docker (multi-arch: amd64/arm64)
docker pull ghcr.io/antre-ai/antre:latest

# Nix (NixOS, nix-darwin and Home Manager modules: docs/src/nix.md)
nix run github:antre-ai/antre

# Or build from source
cargo install antre --git https://github.com/antre-ai/antre
```

## Comparison

| | OpenClaw | Hermes Agent | **Antre** |
|---|---|---|---|
| Primary stack | TypeScript + Swift/Kotlin companion apps | Python + TypeScript TUI/web surfaces | **Rust** |
| Runtime | Node.js + npm/pnpm/bun | Python + uv/pip, optional Node UI pieces | **Single Rust binary** |
| Local checkout size\* | ~1.1M app LoC | ~152K app LoC | **~270K Rust LoC** |
| Architecture | Broad gateway, channel, node, and app ecosystem | CLI/gateway agent with learning loop and research tooling | **Persistent personal agent server with modular crates** |
| Crates/modules | npm packages, extensions, apps | Python packages, plugins, tools, TUI | **59 Rust workspace crates** |
| Sandbox/backends | App-level permissions, browser/node tools | Local, Docker, SSH, Daytona, Singularity, Modal | **Docker/Podman + Apple Container + WASM + Seatbelt/bubblewrap** |
| Auth/access | Pairing and local gateway controls | CLI and messaging gateway setup | **Password + Passkey + API keys + Vault** |
| Voice I/O | Voice wake and talk modes | Voice memo transcription | **Built-in STT + TTS providers** |
| MCP | Plugin/integration support | MCP integration | **stdio + HTTP/SSE, resources, prompts, sampling, elicitation** |
| Skills | Bundled, managed, and workspace skills | Self-improving skills and Skills Hub support | **Bundled/workspace skills + autonomous improvement + OpenClaw import** |
| Memory/RAG | Plugin-backed memory and context engine | Agent-curated memory, session search, user modeling | **SQLite + FTS + vector memory** |

\* LoC measured with `tokei`, excluding `node_modules`, generated build output, `dist`, and `target`.

> [Full comparison in the docs →](https://antre-ai.github.io/docs/comparison.html)

## Architecture — Crate Map

Current Rust workspace: ~270K LoC across 59 crates. The table below groups the main crates by role so the architecture stays scannable.

**Core runtime**:

| Crate | LoC | Role |
|-------|-----|------|
| `antre-gateway` | 37.4K | HTTP/WS server, RPC, auth, startup wiring |
| `antre-tools` | 37.0K | Tool execution, sandboxing, WASM tools |
| `antre-providers` | 18.9K | LLM provider implementations |
| `antre-agents` | 14.5K | Agent loop, streaming, prompt assembly |
| `antre-chat` | 14.2K | Chat engine, agent orchestration |
| `antre-config` | 10.3K | Configuration, validation |
| `antre-httpd` | 9.9K | HTTP server primitives and middleware |
| `antre` (CLI) | 4.7K | Entry point, CLI commands |
| `antre-sessions` | 3.5K | Session persistence |
| `antre-common` | 1.5K | Shared utilities |
| `antre-service-traits` | 1.2K | Shared service interfaces |
| `antre-protocol` | 0.7K | Wire protocol types |

**Feature and integration crates**:

| Category | Crates | Combined LoC |
|----------|--------|-------------|
| Channels | `antre-telegram`, `antre-whatsapp`, `antre-signal`, `antre-discord`, `antre-msteams`, `antre-matrix`, `antre-slack`, `antre-nostr`, `antre-channels` | 34.0K |
| Web and APIs | `antre-web`, `antre-webhooks` | 10.8K |
| Extensibility | `antre-mcp`, `antre-mcp-agent-bridge`, `antre-skills`, `antre-plugins` | 11.5K |
| Memory and context | `antre-memory`, `antre-qmd`, `antre-code-index`, `antre-projects` | 11.7K |
| Voice and browser | `antre-voice`, `antre-browser` | 9.2K |
| Auth and security | `antre-auth`, `antre-oauth`, `antre-vault`, `antre-secret-store`, `antre-network-filter`, `antre-tls` | 8.5K |
| Scheduling and automation | `antre-cron`, `antre-caldav` | 4.7K |
| Setup and import | `antre-provider-setup`, `antre-openclaw-import`, `antre-onboarding` | 11.7K |
| Native and node hosts | `antre-node-host`, `antre-courier` | 5.7K |
| WASM tools | `antre-wasm-precompile`, `antre-wasm-calc`, `antre-wasm-web-fetch`, `antre-wasm-web-search` | 1.4K |
| Mods | `antre-mods` | 10.7K |
| Supporting crates | `antre-media`, `antre-metrics`, `antre-tailscale`, `antre-canvas`, `benchmarks` | 2.1K |

Use `--no-default-features --features lightweight` for constrained devices (Raspberry Pi, etc.).

## Security

- **Small unsafe surface** — core agent/gateway code stays safe Rust; unsafe is isolated to Swift FFI, local model wrappers, and precompiled WASM boundaries
- **Sandboxed execution** — Docker + Apple Container, per-session isolation, and an OS-level sandbox (macOS Seatbelt, Linux bubblewrap) when no container runtime is installed
- **Secret handling** — `secrecy::Secret`, zeroed on drop, redacted from tool output
- **Authentication** — password + passkey (WebAuthn), rate-limited, per-IP throttle; pair a phone or the desktop shell with a QR or short code, and sign any device out from Settings › Devices
- **SSRF protection** — DNS-resolved, blocks loopback/private/link-local
- **Origin validation** — rejects cross-origin WebSocket upgrades
- **Hook gating** — `PreToolUse` hooks can inspect/block any tool invocation
- **Supply chain integrity** — [artifact attestations](https://github.com/antre-ai/antre/attestations), Sigstore keyless signing, GPG signing (YubiKey), SHA-256/SHA-512 checksums

See [Security Architecture](https://antre-ai.github.io/docs/security.html) for details.
Verify releases with `gh attestation verify <artifact> -R antre-ai/antre` or see [Release Verification](https://antre-ai.github.io/docs/release-verification.html).

## Features

- **Reasoning Defaults** - Configurable default thinking effort for model-less and new main sessions, with explicit per-session Off or level overrides
- **AI Gateway** — Multi-provider LLM support (OpenAI Codex, GitHub Copilot, Local, 40+ API-key providers including Together, Hugging Face, NVIDIA, Vercel, Cloudflare, Amazon Bedrock and Azure OpenAI), image generation through Codex or an OpenAI/Gemini/xAI key, web search through Claude, OpenAI or Gemini search tools with cited sources, streaming responses, agent loop with sub-agent delegation (background tasks survive restarts, resume where they stopped and report back to their session), `/goal` to keep working toward a goal across turns with a progress check, turn budget and notifications, `/loop` to rerun a prompt on an interval or at delays the agent picks with `schedule_wakeup`, a live plan card the agent keeps current with `update_plan`, background shell commands the agent follows with `shell_output` and is told about when they end, listed in a tray with a stop button, one composer chip for where the agent works (sandbox or machine), the sandbox's network (off, your list, open) and its permission mode (plan first, ask, auto, no confirmation), enforced on every tool call, session modes, parallel tool execution
- **Model Catalog** — One catalog of model names, context windows, capabilities, prices and retirement dates merged from overrides, live `/models`, a background-refreshed models.dev copy and a bundled snapshot; pickers show readable names and context sizes, compaction budgets from the current model's real window, and features pick models by role instead of hard-coded ids; Settings › Models and providers shows one row per provider with its status (ready, error, out of quota until the reset), a refresh per provider, and starred models listed first in the picker; several accounts per provider (API keys, setup tokens, or several Codex, Copilot and Kimi Code OAuth logins) from the UI, `antre.toml` or the environment, with calls moving to the next account on a rate limit, quota or key error before falling back to other providers, or one account chosen per conversation, agent, task, channel or fallback model
- **Communication** — Web UI with a resizable sidebar, a chat column that switches between reading width and the full chat area, a searchable Settings page with an Appearance section for the theme, reasoning shown as a collapsible step before each tool call or reply, command-palette agent prompts and Markdown copy/export, a `/context` grid of what fills the context window, `/cost` and `/usage` with session cost and provider plan limits, `/model` by name, `/effort` and a fast-mode toggle (OpenAI priority processing), per-tool cards with inline diffs and a live task checklist, keyboard command approvals whose "always allow" writes the exact command or a chosen pattern to `tools.exec.allowlist` (listed and revocable in Settings › Authentication), the agent's `ask_user` questions and MCP elicitation forms answered from a card above the composer, session groups, pins and status/branch filters with drag and drop, sidebar rows that show what each session is doing (replying, awaiting approval, failure reason, unread reply count, pull request and CI state, branch diff and unpushed commits), a chat header that names the session's agent before its title and switches it, a browser tab with the session, its agent, replies missed in the background and a status dot on the icon, chapters with a table of contents, an end-of-turn next-step box and agent-proposed follow-up sessions, rewind of the conversation, the code or both (like `/rewind`), regenerate and edit with earlier versions kept in the thread (◀ n/m ▶) and their files restored when switching, an editable message queue, `@file` and folder mentions resolved for the agent, custom slash commands from `.claude/commands` files, ↑/Ctrl+R prompt history, pasted or dropped attachments, and replies streamed through Antre's own incremental Markdown parser (finished blocks never re-render) with Mermaid/KaTeX rendering, Telegram, Signal, Microsoft Teams, Discord, Slack with native live tool cards, Nostr DMs + NIP-29 group chat (incl. Block's Buzz channels), tool approvals, MCP questions and the agent's `ask_user` questions answered right in the chat (Telegram inline keyboards, Discord and Slack buttons, Teams cards, Matrix polls, numbered text elsewhere), API access, voice I/O (8 TTS + 8 STT providers with ordered fallback chains, including Gemini transcription, live transcription with OpenAI Realtime and Gemini Live) with voice-note transcription on Telegram, Signal, Discord, Matrix and WhatsApp, channel photos kept at full size (large ones as session files, resized only for the model), mobile PWA with push notifications, and end-to-end encrypted native push (APNS, FCM, UnifiedPush) through a stateless relay with per-device fallback
- **Reliable Delivery** — Channel replies go through a persisted outbox with retries, per-chat ordering and visible failures; one run per session, with sync callers, quota-parked runs and background sub-agent results waiting their turn instead of racing; a run parked on a provider quota shows as waiting, not running, in the chat and the sidebar, with the provider, the reset time and a countdown
- **Desktop Shell (preview)** — A Tauri 2 window around the web UI that runs or reuses the local daemon, stays in the tray, or opens a remote daemon; not packaged in releases yet
- **Mobile App (preview)** — The same shell built for iOS and Android: a thin client of your daemon, signed in by device pairing (session kept in the Keychain on iOS), with end-to-end encrypted notifications (APNS on iOS, FCM on Android) decrypted on the phone; not published yet
- **Memory & Recall** — Per-agent memory workspaces, embeddings-powered long-term memory, hybrid vector + full-text search with optional reranking (chat model, Cohere, Jina, Voyage or a local `/rerank`), session persistence with auto-compaction (a model writes the summary in the background before the limit, recent messages stay verbatim, and it pauses with an explanation when it no longer helps, hooks can refuse or instruct it, `/autocompact` sets its size per model, and idle conversations can be compacted too), cross-session recall, Cursor-compatible project context, context-file safety scanning
- **Managed Files** - Authenticated nested file management in Settings, with an agent-advertised host path and independent read-only-by-default mounts for Docker, Podman, and Apple Container sandboxes
- **Side Panes** — Terminal, Files, Changes and Browser panes next to the chat, per session: shells in the session workspace or its sandbox container (readable by the agent through `terminal_read`), a workspace tree with a syntax-highlighted viewer that obeys the fs allow/deny lists, the session's diff with line comments sent to the agent, and a live CDP screencast of the agent's browser you can take control of; another session can open beside the chat as a split view, and `/btw` side questions get their own pane instead of landing in the thread
- **Git Workflow** — from a chat, see the session branch and its status, stage files or single hunks, commit with a message drafted by the agent, push the session branch, open a GitHub pull request and follow its checks and review comments in the session, with a per-PR auto-fix that wakes the agent on a CI failure, a conflict or a review comment to fix and push under the session's permission mode, rebase on the base branch (never merge) and remove the session worktree; the UI's outward actions only run on a click
- **3D Model Previews** — glTF/GLB, OBJ, STL and FBX files open in a 3D viewer in the Files pane and as cards in the chat when the agent produces them (orbit, zoom, pan, reset view, wireframe, theme-aware background); three.js loads only when a model is shown, and models can never make the browser contact another host
- **Emulator Previews** — opt-in Emulators pane streaming the Android emulators (adb) and iOS Simulators (simctl, input through idb) of the gateway host, with take-control taps, swipes, keys and text, and an `emulator` agent tool (list, screenshot, boot, install, launch, open URL, tap, swipe, type) whose control asks once per chat and device through the permission mode
- **Desktop App Previews** — opt-in Desktop pane and `desktop` agent tool for windows of allowlisted apps on the gateway host (macOS, Windows): live capture, and clicks, scrolling and keys when `allow_input` is on, refused where another app covers the point or the window lacks focus
- **Design Canvas** — Agent-built HTML designs in a live preview pane (versions and revert, phone/tablet/desktop viewports, element picking into the composer, comment pins sent to the agent), MCP Apps and HTML snippets rendered inline, artifact cards in the chat and an artifact list per chat or project, starter design systems as skills, sandboxed previews served on the app port (works behind any reverse proxy) or, when the browser reaches it, a separate render origin (CSP sandbox, no network, framed by the app only, vendored scripts only: Preact and Tailwind; HTTPS with the app's certificate when TLS is on), single-file HTML/ZIP/PNG/PDF export and private-by-default publishing
- **Safer Agent Editing** — Automatic checkpoints before built-in skill and memory mutations, restore tooling, session branching
- **Learning Loop** — Opt-in background review that turns finished conversations into skill and memory patches under strict anti-hoarding rules, a curator that ages and archives unused skills, write-approval staging and an append-only ledger with single-change rollback, reviewed from Settings › Learning (`learning.*` RPC)
- **Extensibility** — MCP servers (stdio + HTTP/SSE) with resources, prompts, roots, sampling with spend limits, elicitation, per-server tool approval policies (read-only tools auto-allowed, "always allow" remembered per tool, ask every time, allow all, untrusted) and deferred tool schemas, skill system, 17 lifecycle hook events with circuit breaker, speaking the Claude Code hook protocol (older hooks converted once on upgrade), destructive command guard
- **Mods** — sandboxed WASM mods that add tools, hooks (with tool matchers), panels, status items, palette commands and a settings page, all drawn by the app from declarative views (no mod HTML or script in the page); capability manifests reviewed per capability (each can be refused), a consent hash re-asked when an update widens access or changes signer, mod-to-mod dependencies, a signed registry (Sigstore keyless or minisign, signed index with rollback and expiry checks, `antre mods verify-release`), and content-pinned shell hooks; Claude Code plugins install as mods (hooks and agents active)
- **Claude Code compatibility** — subagents from `.claude/agents`, output styles as session modes (`/output-style`), a command-driven status line under the composer, and `@path` imports in `CLAUDE.md`/`AGENTS.md`
- **Agent Client Protocol** — drives external ACP agents (`codex-acp`, `claude-agent-acp`, Gemini CLI, opencode, or any agent added by its command) in the same chat, with tool cards, diffs, plans, approvals and resumed sessions, and serves Antre to ACP clients over stdio via `antre acp`
- **First Run** — Opens onboarding in your browser with the setup code pre-filled, serves certificate-free `http://localhost`, offers once to trust a name-constrained local CA for LAN HTTPS, and pins the web UI URL below the terminal logs (with an `ssh -L` hint over SSH)
- **OpenAI-Compatible API** — `/v1/chat/completions` (streaming and not), `/v1/responses` and `/v1/models` for IDEs, scripts and OpenAI SDKs: a provider model id calls that model behind the failover chain (client tools passed through), `agent:<id>` runs a turn of an Antre agent with its tools and memory; scoped keys (models and/or given agents) usable only on `/v1`, per-key rate limits and usage in Settings › OpenAI-compatible API, CORS off by default; agent sessions are kept and listed apart in the sidebar, one collapsed section per key
- **Security** — Encryption-at-rest vault (XChaCha20-Poly1305 + Argon2id), password + passkey + API key auth, sandbox isolation, SSRF/CSWSH protection
- **Operations** — Cron scheduling, durable local CalDAV, Gmail, Himalaya email, and reusable Slack/Discord/Matrix/Teams message datasets, provider-specific read-only agent tools, fast full-text search, JSONL/Markdown projections, agent instrumentation (Langfuse for LLM traces, OTLP for Grafana/Datadog), Prometheus metrics, cloud deploy (Fly.io, DigitalOcean), NixOS, nix-darwin and Home Manager modules (hardened systemd unit, rootless Podman sandbox, declarative `antre.toml`), Tailscale integration, managed SSH deploy keys, host-pinned remote targets, live tool inventory in Settings, and CLI/web remote-exec doctor flows

## How It Works

Antre is a **local-first persistent agent server** — a single Rust binary that
sits between you and multiple LLM providers, keeps durable session state, and
can meet you across channels without handing your data to a cloud relay.

```
┌─────────────┐  ┌─────────────┐  ┌─────────────┐
│   Web UI    │  │  Telegram   │  │  Discord    │
└──────┬──────┘  └──────┬──────┘  └──────┬──────┘
       │                │                │
       └────────┬───────┴────────┬───────┘
                │   WebSocket    │
                ▼                ▼
        ┌─────────────────────────────────┐
        │          Gateway Server         │
        │   (Axum · HTTP · WS · Auth)     │
        ├─────────────────────────────────┤
        │        Chat Service             │
        │  ┌───────────┐ ┌─────────────┐  │
        │  │   Agent   │ │    Tool     │  │
        │  │   Runner  │◄┤   Registry  │  │
        │  └─────┬─────┘ └─────────────┘  │
        │        │                        │
        │  ┌─────▼─────────────────────┐  │
        │  │    Provider Registry      │  │
        │  │  Multiple providers       │  │
        │  │  (Codex · Copilot · Local)│  │
        │  └───────────────────────────┘  │
        ├─────────────────────────────────┤
        │  Sessions  │ Memory  │  Hooks   │
        │  (JSONL)   │ (SQLite)│ (events) │
        └─────────────────────────────────┘
                       │
               ┌───────▼───────┐
               │    Sandbox    │
               │ Docker/Apple  │
               │  Container    │
               └───────────────┘
```

See [Quickstart](https://antre-ai.github.io/docs/quickstart.html) for gateway startup, message flow, sessions, and memory details.

## Getting Started

### Build & Run

Requires [just](https://github.com/casey/just) (command runner) and Node.js (for Tailwind CSS).

```bash
git clone https://github.com/antre-ai/antre.git
cd antre
just build-css                  # Build Tailwind CSS for the web UI
just build-release              # Build in release mode
cargo run --release --bin antre
```

For a full release build including WASM sandbox tools:

```bash
just build-release-with-wasm    # Builds WASM artifacts + release binary
cargo run --release --bin antre
```

Open `https://antre.localhost:3000`. On first run, a setup code is printed to
the terminal — enter it in the web UI to set your password or register a passkey.

Optional flags: `--config-dir /path/to/config --data-dir /path/to/data`

### Docker

```bash
# Docker / OrbStack
docker run -d \
  --name antre \
  -p 13131:13131 \
  -p 13132:13132 \
  -p 1455:1455 \
  -v antre-config:/home/antre/.config/antre \
  -v antre-data:/home/antre/.antre \
  -v /var/run/docker.sock:/var/run/docker.sock \
  ghcr.io/antre-ai/antre:latest
```

Open `https://localhost:13131` and complete the setup. For unattended Docker
deployments, set `ANTRE_PASSWORD`, `ANTRE_PROVIDER`, and `ANTRE_API_KEY`
before first boot to skip the setup wizard. See [Docker docs](https://antre-ai.github.io/docs/docker.html)
for Podman, OrbStack, TLS trust, and persistence details.

### Cloud Deployment

| Provider | Deploy |
|----------|--------|
| DigitalOcean | [![Deploy to DO](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/antre-ai/antre/tree/main) |

**Fly.io** (CLI):

```bash
fly launch --image ghcr.io/antre-ai/antre:latest
fly secrets set ANTRE_PASSWORD="your-password"
```

All cloud configs use `--no-tls` because the provider handles TLS termination.
See [Cloud Deploy docs](https://antre-ai.github.io/docs/cloud-deploy.html) for details.

## License

MIT

The interface ships the fonts Geologica, Atkinson Hyperlegible Next and
Atkinson Hyperlegible Mono, under the SIL Open Font License 1.1. Their licences
are in [`crates/web/src/assets/fonts/`](crates/web/src/assets/fonts/).
