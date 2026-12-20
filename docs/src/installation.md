# Installation

Antre is distributed as a single self-contained binary. Choose the installation method that works best for your setup.

## Quick Install (Recommended)

The fastest way to get started on macOS or Linux:

```bash
curl -fsSL https://antre-ai.github.io/install.sh | sh
```

This downloads the latest release for your platform and installs it to `~/.local/bin`.
On Windows, see [Windows](#windows).

## Package Managers

### Homebrew (macOS / Linux)

```bash
brew install antre-ai/tap/antre
```

### Nix

```bash
nix run github:antre-ai/antre
```

NixOS, nix-darwin and Home Manager modules: see
[Nix, NixOS and Home Manager](nix.md).

## Linux Packages

Package filenames are versioned on every release. Use the installer script below instead of hardcoding GitHub release asset names.

### Debian / Ubuntu (.deb)

```bash
# Install the latest .deb package
curl -fsSL https://antre-ai.github.io/install.sh | sh -s -- --method=deb
```

### Fedora / RHEL (.rpm)

```bash
# Install the latest .rpm package
curl -fsSL https://antre-ai.github.io/install.sh | sh -s -- --method=rpm
```

### Arch Linux (.pkg.tar.zst)

```bash
# Install the latest package
curl -fsSL https://antre-ai.github.io/install.sh | sh -s -- --method=arch
```

### Snap

```bash
sudo snap install antre
```

### AppImage

```bash
# Install the latest AppImage
curl -fsSL https://antre-ai.github.io/install.sh | sh -s -- --method=appimage
```

## Proxmox VE

On a Proxmox VE host, as root, this creates a Debian LXC container running
Antre as a systemd service:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/antre-ai/antre/main/deploy/proxmox/ct/antre.sh)"
```

The quick installer runs the same script when it detects a Proxmox VE host
(or with `--method=proxmox`). Inside the container, config lives in
`/etc/antre`, data in `/var/lib/antre`, and `update` installs the latest
release. See [`deploy/proxmox/README.md`](https://github.com/antre-ai/antre/blob/main/deploy/proxmox/README.md).

## Windows

In PowerShell:

```powershell
irm https://raw.githubusercontent.com/antre-ai/antre/main/install.ps1 | iex
```

This downloads the latest `antre-<version>-x86_64-pc-windows-msvc.exe`
release, checks its SHA-256, installs it as
`%LOCALAPPDATA%\Programs\Antre\antre.exe` and adds that folder to your user
`PATH`. Set `ANTRE_VERSION`, `ANTRE_INSTALL_DIR` or `ANTRE_NO_PATH=1` before
running it to change that. You can also download the `.exe` from the
[releases page](https://github.com/antre-ai/antre/releases) and run it
directly.

The releases page also has the desktop app, which runs the daemon for you
in a window: `antre-desktop-<version>-x86_64-pc-windows-msvc.msi` or
`antre-desktop-<version>-x86_64-pc-windows-msvc-setup.exe`. Both install for
the current user and bundle the same `antre.exe`. They are not
Authenticode-signed yet, so Windows SmartScreen warns on first run; check
the download against its `.sha256` file or its Sigstore signature (see
[Release Verification](release-verification.md)) before choosing **Run anyway**.

What differs from macOS and Linux:

- **Directories**: config in `%APPDATA%\Antre`, data in
  `%LOCALAPPDATA%\Antre`. Versions before this one used
  `%USERPROFILE%\.config\antre` and `%USERPROFILE%\.antre`: the first start
  moves them (and the older Moltis directories), leaving a link at the old <!-- rebrand:keep -->
  path, as described in [Migrating from Moltis](legacy-migration.md). <!-- rebrand:keep -->
  `--config-dir`, `--data-dir`, `ANTRE_CONFIG_DIR` and `ANTRE_DATA_DIR` work
  as on other platforms.
- **Shell**: commands the agent runs on the host, hooks, `context_command`
  and project setup commands run in PowerShell 7 (`pwsh`) when it is
  installed, else in Windows PowerShell 5.1 (`powershell.exe`). The agent is
  told which one, since 5.1 lacks `&&` and `||`. Set
  `[tools.exec] shell = "pwsh"`, `"powershell"` or `"sh"` (Git Bash, MSYS2)
  to choose; a shell that is not in `PATH` falls back to the default with a
  warning. The choice is fixed at startup. Commands in a container sandbox
  still run with `sh`.
- **Sandbox**: with Docker Desktop in Linux containers mode, commands run in
  a container as elsewhere. Without it, the OS sandbox runs commands with
  bubblewrap inside WSL 2 when a distribution has `bwrap`
  ([setup](sandbox.md#windows-wsl-2)), else in an AppContainer inside a Job
  Object ([details](sandbox.md#windows-appcontainer)). Only when neither
  works does Antre fall back to `restricted-host`: the environment is
  cleared but there is no filesystem isolation and no resource limit, so
  every command asks for approval. Docker in Windows containers mode is not
  used.
- **Background service**: `antre service install` registers a per-user
  Scheduled Task started at logon, without administrator rights
  ([details](service.md#windows)).
  Start `antre` from a terminal, or use the desktop shell.

### Desktop shell

The Tauri desktop shell (`apps/tauri`) ships with the `antre` daemon inside,
for every desktop platform:

| Platform | Files |
|---|---|
| macOS (Apple silicon, Intel) | `.dmg`, zipped `.app` |
| Linux (x86_64, arm64) | `.deb`, `.rpm`, `.AppImage` |
| Windows (x86_64) | per-user `.msi` and NSIS `-setup.exe` |

Each release attaches them as `antre-desktop-<version>-<target>.<ext>`, with
checksums and Sigstore signatures. They are not code-signed yet: macOS asks
to confirm the first launch (right-click → Open), Windows SmartScreen warns.
The `Desktop` workflow also builds them on every change to `main`
(`antre-desktop-<target>` artifacts). To build the Windows installers
yourself:

```powershell
cargo install tauri-cli --version "^2" --locked
bash apps/tauri/scripts/stage-sidecar.sh --no-default-features --features portable
cd apps/tauri
cargo tauri build --config tauri.bundle.conf.json --bundles msi,nsis
```

The installers download the WebView2 runtime if it is missing (it ships
with Windows 11).

### Building on Windows

Install Rust, the Visual Studio Build Tools (C++ workload) and Strawberry
Perl (vendored OpenSSL needs it), then build the same feature set as the
release `.exe`:

```powershell
cargo build --release -p antre --no-default-features --features portable
```

The default `full` feature set adds zvec, whose native runtime release
packages do not bundle; it has not been tried on Windows.

## Docker

Multi-architecture images (amd64/arm64) are published to GitHub Container Registry:

```bash
docker pull ghcr.io/antre-ai/antre:latest
```

See [Docker Deployment](docker.md) for full instructions on running Antre in a container.

## Build from Source

### Prerequisites

- Rust 1.91 or later
- A C compiler (for some dependencies)
- [just](https://github.com/casey/just) (command runner)
- Node.js (for building Tailwind CSS)

### Clone and Build

```bash
git clone https://github.com/antre-ai/antre.git
cd antre
just build-css           # Build Tailwind CSS for the web UI
just build-release       # Build in release mode
```

For a full release build including WASM sandbox tools:

```bash
just build-release-with-wasm
```

The binary will be at `target/release/antre`.

### Install via Cargo

```bash
cargo install antre --git https://github.com/antre-ai/antre
```

## First Run

After installation, start Antre:

```bash
antre
```

On first launch, when you run it from a terminal on your desktop, Antre opens
the web UI in your browser at `http://localhost:<port>/onboarding`. The
onboarding page walks you through protecting Antre, adding a model
provider, and picking a name for your agent.

- **The setup code is filled in for you.** The link Antre opens carries it in
  the URL fragment (`#setup=…`), which browsers never send to the server. The
  page removes it from the address bar after reading it.
- **No certificate warning.** On a loopback bind (the default), new installs
  serve plain HTTP. Browsers treat `http://localhost` as a secure context, so
  passkeys work without trusting a certificate. See
  [TLS / HTTPS](configuration.md#tls--https).
- **The URL stays visible.** In an interactive terminal, a status line pinned
  below the logs shows the URL and setup code until onboarding is finished,
  then switches to `● Antre running at …`. Without a terminal (Docker, a
  service, piped output), Antre prints a "next step" box after startup and
  repeats the URL in the log every minute until onboarding is finished.

Antre never opens a browser over SSH, in a container, in CI, or under a
service manager. Over SSH it prints the `ssh -L` command that forwards the port
to your computer instead. Use `--no-open-browser`, `--open-browser`, or
[`server.open_browser`](configuration.md#opening-the-browser-on-start) to
change this.

```admonish tip
Antre picks a random available port on first install to avoid conflicts. The port is saved in your config and reused on subsequent runs.
```

```admonish note
Authentication is only required when accessing Antre from a non-localhost address (e.g., over the network). When this happens, a one-time setup code is printed to the terminal for initial authentication setup.
```

## Verify Installation

```bash
antre --version
```

## Updating

### Update notifications

Release builds check the [GitHub releases of
`antre-ai/antre`](https://github.com/antre-ai/antre/releases) once an hour
and show a banner in the web UI when a newer version exists. `/update` and the
update button use the same check.

- Stable builds are offered stable releases only; pre-release builds also see
  pre-releases. Drafts are ignored.
- Versions are compared as `YYYYMMDD.NN` (date, then sequence number), so the
  highest version wins, not the most recently published release.
- The check uses the unauthenticated GitHub API (60 requests per hour per IP
  address). It revalidates with `ETag`, and when GitHub reports the limit as
  spent it waits until the reset time (or the `Retry-After` delay) before
  asking again, keeping the last known result meanwhile.
- Development builds (no `ANTRE_VERSION` at build time) never check.

To read releases from a fork or a mirror, set `update_releases_url` under
`[server]` to its GitHub Releases API URL, or to a `releases.json` manifest:

```json
{ "stable": { "version": "20261201.01", "release_url": "https://…" } }
```


### Homebrew

```bash
brew upgrade antre
```

### From Source

```bash
cd antre
git pull
just build-css
just build-release
```

## Uninstalling

### Homebrew

```bash
brew uninstall antre
```

### Windows

Delete `%LOCALAPPDATA%\Programs\Antre` and remove it from your user `PATH`
(Settings → System → About → Advanced system settings → Environment
Variables).

### Remove Data

Antre stores data in two directories (under `%USERPROFILE%` on Windows):

```bash
# Configuration
rm -rf ~/.config/antre

# Data (sessions, databases, memory)
rm -rf ~/.antre
```

```admonish warning
Removing these directories deletes all your conversations, memory, and settings permanently.
```
