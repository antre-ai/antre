# Antre shell (Tauri 2)

A thin Tauri 2 window around the web UI served by the Antre daemon.
Findings, measurements and recommendation: `plans/research/tauri-spike.md`.

Separate Cargo workspace, not built by the root `cargo build`.

```bash
cd apps/tauri
cargo run                             # the server chosen in the app; at first this computer (a sidecar, or the configured daemon if already running)
cargo run -- --sidecar --isolated     # always a sidecar, own data dir
cargo run -- --remote https://host:13131   # pair with a short code; ANTRE_API_KEY (operator.admin) skips pairing
cargo run --features embedded -- --embedded   # needs `just build-web-assets` first
cargo test
node pages-test/run.mjs               # the app's own page in a browser (after a cargo build)
npm ci && npm run tauri -- ios dev "iPhone 18 Pro"   # iOS app in the simulator (docs/src/mobile-app.md)
```

The sidecar needs a `antre` binary: next to the shell, `ANTRE_BIN`, `PATH`,
or `--antre PATH`.

## Behaviour

- **Own page** (`pages/`): reaches the current server, and lists, adds and
  forgets servers. The same page serves the desktop and mobile apps; it is the
  only one with Tauri IPC (`src/own_page.rs`). `build.rs` copies the fonts of
  the web UI into it, and the page into `dist/` for the desktop app.
- **One instance**: launching the app again focuses the running window.
- **Several servers**: "Change Server…" in the tray. The choice is kept in
  `servers.json` and used at the next launch; the command line wins over it. A
  sidecar keeps running while a remote server is shown.
- **Tray**: closing the window hides it and the agent keeps running; "Quit
  Antre" in the tray (or Cmd+Q / SIGTERM) stops the window and the sidecar.
- **Notifications**: a native notification when the sidecar crashes and
  comes back, or keeps crashing; and, while the window is not in front, when
  a web chat's reply finishes or a command needs approval (short commands
  can be approved from the notification). The shell listens to the daemon
  itself, with its own `operator.read` + `operator.approvals` key minted by
  `antre auth create-api-key`; see `docs/src/desktop-app.md`.
- **Remote**: the window opens the daemon's pairing page
  (`/login?pair`). The user types the code shown by Settings › Devices on a
  signed-in device, or shows a code that a signed-in device approves; no
  password is typed in the shell, and the session is listed (and revocable)
  as "Antre desktop on …". For unattended setups, an API key with
  `operator.admin` in `ANTRE_API_KEY` is traded for a one-time session ticket
  (`POST /api/auth/session-ticket`) instead.
- Pages served by a daemon get no Tauri IPC (`capabilities/local.json`).

## Not covered yet

The shell replaces the gpui client (`apps/desktop`), the SwiftUI macOS app
(`apps/macos`) and the iOS app (`apps/ios`), all removed after the spike.
Chat, settings, onboarding, logs and the network audit come from the web UI.
These are still missing:

- **Releases**: no release job packages or notarizes the shell, so releases
  ship no desktop app until one exists (`scripts/notarize-macos.sh` is kept
  for it).
- **Daemon as a service**: the sidecar stops when the shell quits. The gpui
  app installed the daemon as a launchd/systemd user service ("Where should
  Antre run?") so channels and cron kept running, restarted it when stopped,
  and offered "Restart daemon" after an update. The shell reuses a daemon that
  is already running, so `antre service install` covers this by hand.
- **Servers**: no Bonjour/mDNS discovery or SSH tunnel, and no renaming.
- **Remote TLS**: the daemon's self-signed certificate is rejected unless its
  CA is trusted by the system; the gpui app showed the fingerprint and pinned
  it.
- **Credentials**: no password-to-scoped-API-key exchange and no keychain
  storage; a remote daemon needs an `operator.admin` key in `ANTRE_API_KEY`
  or a sign-in in the window.
- **Chat notifications on a paired remote**: a remote window signed in by
  pairing gives the shell no key, so only `ANTRE_API_KEY` enables them there.
- **Mobile**: the same crate builds the iOS and Android apps (preview, not
  published): a thin client of a remote daemon, paired with a short code,
  with encrypted pushes through `apps/courier` (APNS on iOS, FCM on
  Android). See `docs/src/mobile-app.md`. No share extension or widget yet.

## Packaging with the sidecar

```bash
apps/tauri/scripts/stage-sidecar.sh             # release antre → binaries/antre-<triple>
cd apps/tauri && cargo tauri build --config tauri.bundle.conf.json
```

`tauri.bundle.conf.json` adds the `externalBin` entry; it is kept out of
`tauri.conf.json` so plain `cargo build` does not require a staged binary.

On Windows, `--bundles msi,nsis` builds per-user MSI and NSIS installers
(WebView2 is downloaded during install if missing). The daemon is started
without a console window.

The `Desktop` workflow (`.github/workflows/desktop.yml`) bundles the shell for
macOS (arm64, x86_64: `.dmg` and zipped `.app`), Linux (x86_64, arm64: `.deb`,
`.rpm`, `.AppImage`) and Windows (x86_64: `.msi`, `-setup.exe`), with the
daemon built with embedded web assets and WASM tools. It uploads
`antre-desktop-<target>` artifacts on every push to `main`; `release.yml`
calls it with the tag and attaches the signed installers to the release. None
are code-signed (Developer ID, Authenticode) yet.

## Benchmarks

```bash
node bench/build.mjs
cargo build
caffeinate -d -u node bench/run.mjs --runs 3 --out bench/results/<date>/matrix
node bench/summarize.mjs bench/results/<date>/matrix   # Markdown tables (medians)
```

`cargo build` after `node bench/build.mjs`: the shell embeds `dist/` at
compile time. Keep the display awake and unlocked: WKWebView stops `requestAnimationFrame`
and throttles timers when the window is hidden or the display sleeps. The
bench window is focused and kept on top for the same reason.

WebKitGTK (Linux): `bench/webkitgtk/README.md` runs the same pages in a
container, or natively on a Linux machine.

The canvas page also loads its designs from a separate design origin
(`bench/origin.mjs`, port 48790), like the canvas render port. `run.mjs`
starts it. For iOS, open the page in the simulator's Safari (same WebKit as
WKWebView; the app has no bench mode):

```bash
node bench/origin.mjs --serve-dist 48791 --out ios.json &
xcrun simctl openurl booted "http://127.0.0.1:48791/canvas.html?report=http://127.0.0.1:48790/report"
```

Before any user gesture, WebKit runs `requestAnimationFrame` at 30 fps in
every cross-origin frame (2026-11-30, macOS 27 and the iOS 27.2 simulator,
`bench/results/2026-11-30-design-origin`): `srcdoc` with an opaque origin,
the render port with an opaque origin or with its own origin, same-site or
cross-site, and the shell's `antre-render://` scheme alike. Only a
same-origin frame runs at 60 fps, and an almost empty page is capped too, so
this is throttling, not rendering cost. A separate origin does not avoid it;
the user's first touch in the frame does.
