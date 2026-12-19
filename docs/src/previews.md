# Previews: 3D Models, Emulators and Desktop Apps

Besides the [side panes](side-panes.md) for the terminal, files, changes and
browser, the web UI can preview three more kinds of output:

- **3D models** (glTF/GLB, OBJ, STL, FBX) in the Files pane and as a card in
  the chat;
- **Android emulators and iOS Simulators** running on the gateway host, in an
  **Emulators** pane, with an `emulator` tool so the agent can check its own
  app;
- **desktop application windows** on the gateway host, in a **Desktop** pane,
  with a `desktop` tool.

The 3D viewer only reads files the Files pane can already read. Emulators and
desktop windows are different: they let a browser tab, and the agent, see and
drive programs on the machine that runs the gateway. Both are off until you
turn them on in `antre.toml`, and every step is gated as described below.

## 3D models

Click a `.glb`, `.gltf`, `.obj`, `.stl` or `.fbx` file in the Files pane to
open it in the 3D viewer instead of the text viewer. When the agent writes,
reads or names such a file (a `Write`, a command that outputs
`out/model.glb`, a link in its answer), a model card appears in the chat
after that step; click it to open the file in the Files pane.

The viewer: drag to orbit, scroll or pinch to zoom, right-drag (or
Shift+drag) to pan, **Reset the view** to frame the model again, **Wireframe**
to show its edges. The background follows the light or dark theme. Models up
to 64 MiB load.

The 3D library (three.js and its loaders) is a separate chunk, downloaded the
first time a model is shown, like Mermaid diagrams and KaTeX formulas.

### How a model is read

The viewer fetches `GET /api/workspace/raw?session=<key>&path=<path>`, a
protected route (any logged-in identity with `operator.read`). The path is
resolved exactly like `workspace.read`: inside the session's workspace,
without `..` or symbolic links, then through `[tools.fs]` `allow_paths` and
`deny_paths`. The route only serves model files and the files a model refers
to (`.glb .gltf .bin .obj .mtl .stl .fbx .png .jpg .jpeg .webp .ktx2`), with
`X-Content-Type-Options: nosniff`, a `sandbox` CSP and
`Content-Disposition: attachment`, so it can never serve a page on the app
origin.

A glTF or OBJ file can name other files (buffers, textures, materials). The
viewer resolves relative names through the same route, next to the model.
Absolute `http(s)` URLs and `file:` URLs in a model are refused, so opening a
model never makes the browser contact another host. `data:` URIs embedded in
the file are allowed.

## Emulators

The Emulators pane lists the Android emulators and devices `adb` sees and
the booted iOS Simulators, and streams the screen of the one you pick.
**Take control** forwards taps, swipes (drag), scrolling, text and the
Back/Home keys.

- Android: frames come from `adb exec-out screencap`, input goes through
  `adb shell input`. `adb` is looked up in `tools.emulators.adb_path`, then
  `$ANDROID_HOME/platform-tools`, `$ANDROID_SDK_ROOT/platform-tools`,
  `~/Library/Android/sdk/platform-tools` and `PATH`. Booting an AVD needs the
  `emulator` binary next to it (`<sdk>/emulator/emulator`).
- iOS (macOS only): frames come from `xcrun simctl io <udid> screenshot`.
  Input needs [`idb`](https://fbidb.io) (`idb ui tap`, `swipe`, `text`,
  `key`); without it the pane only watches, and the agent can still boot,
  install, launch, open URLs and take screenshots.

The device list refreshes every few seconds; stopped AVDs and Simulators are
listed with their state, and cannot be picked until something boots them. A
phone marked "Not authorized" waits for you to accept the computer on its
screen. Frames are still images
polled a few times a second (about 1–5 per second,
depending on the device), not a video stream: enough to follow an app, not to
judge an animation. A video stream (scrcpy's H.264 or `simctl io
recordVideo`) is a possible follow-up.

The pane is hidden when emulators are turned off or when neither `adb` nor
`xcrun simctl` is found. A missing SDK never stops the gateway: the probes
run once at start-up, and a failure only hides the pane.

### The `emulator` tool

| Action | Effect | Asks first |
|--------|--------|------------|
| `list` | Devices, AVDs and Simulators, with their state | no |
| `screenshot` | Screen of a device, returned as an image | no |
| `boot` | Start an AVD or boot a Simulator | yes |
| `shutdown` | Stop an emulator or Simulator | yes |
| `install` | Install an `.apk` or `.app` from the workspace | yes |
| `launch` | Start an app by package or bundle id | yes |
| `open_url` | Open a URL or deep link | yes |
| `tap`, `swipe`, `type`, `key` | Input, in screen pixels of the last screenshot | yes |

## Desktop apps

The Desktop pane lists the windows of the applications named in
`tools.desktop.apps` and streams the one you pick. With
`tools.desktop.allow_input = true`, **Take control** forwards clicks,
scrolling and keys to that window.

Supported on macOS and Windows (capture through the system window capture
API, input through synthetic system events). On Linux the pane is not
offered yet.

On macOS the process that runs the gateway (the Antre app, or the terminal
that started `antre`) needs **Screen Recording** to see other apps' windows,
and **Accessibility** to send input (System Settings > Privacy & Security).
Without them the pane shows what is missing instead of a black frame.

Input is real: a click moves the host's pointer and brings the window to the
front, keys go to the focused app. It is meant for a machine you are not
using at the same time, such as a build Mac or a virtual machine, or for
short checks while you watch. Two rules keep input on the window you picked:

- clicks, drags and scrolling are refused at a point another app's window
  covers (system overlays such as the menu bar and the Dock aside);
- keys and text are refused unless the window has the focus: click in it
  first.

### The `desktop` tool

| Action | Effect | Asks first |
|--------|--------|------------|
| `list_windows` | Windows of the allowed apps | no |
| `screenshot` | One window, returned as an image | yes |
| `click`, `scroll`, `type`, `key` | Input to one window, in pixels of its last screenshot | yes (and needs `allow_input`) |

## Security model

### Who can see and control what

| Who | 3D models | Emulators | Desktop windows |
|-----|-----------|-----------|-----------------|
| Full-access login, `operator.admin` key | view | watch and control | watch; control with `allow_input` |
| `operator.read` / `operator.write` key | view | watch | watch |
| Other keys, logged-out visitors | — | — | — |
| The agent | already reads files | `emulator` tool, when enabled | `desktop` tool, when enabled |
| Channel sessions (Telegram, Slack…) | — | no tool | no tool |

The rule for watching and controlling is the one the terminal and browser
panes use: whoever may type in a session terminal may drive an emulator or a
window.

### Turned off by default

Nothing about emulators or desktop windows runs until you opt in:

```toml
[tools.emulators]
enabled = true          # Emulators pane and `emulator` tool
# android = true
# ios = true
# adb_path = "/opt/android-sdk/platform-tools/adb"
# idb_path = "/opt/homebrew/bin/idb"
# allow_sandboxed_sessions = false

[tools.desktop]
enabled = true
apps = ["Simulator", "My App"]   # app names (or bundle ids on macOS)
allow_input = false              # true lets people and the agent click and type
# allow_sandboxed_sessions = false
```

`tools.desktop.apps` is an allowlist checked on the server for every list,
frame and input: a window of another app is never listed, streamed or
driven, even if a client asks for its id. `["*"]` allows every app; the
config validator warns about it.

The Cargo features `emulators` and `desktop-preview` compile the code in
(both on by default in the `antre` binary); without them the config is
accepted and ignored.

### Agent tools and permission modes

The `emulator` and `desktop` tools are only registered when their section is
enabled. They follow the session's [permission mode](permission-modes.md):

- **Plan**: refused, like every tool with effects.
- **Default** and **Accept edits**: the first action marked "asks first"
  asks you, once per session and target: a device for the `emulator` tool
  ("let the agent control the iOS Simulator *iPhone 18 Pro* in this chat"),
  an application for the `desktop` tool. Approved, the agent may act on that
  target in that session until the gateway restarts; declined or left
  unanswered, the action fails and the agent is told why.
- **Auto**: the auto-mode reviewer judges that same request.
- **Bypass**: runs without asking.

`install` only takes a file inside the session's workspace, resolved like
the Files pane does (no `..`, no symbolic links, `[tools.fs]` lists).

### Sandboxed sessions

Emulators and windows live on the gateway host, outside any sandbox. A
session that runs in a container sandbox could use them to act on the host,
so the tools refuse sandboxed sessions unless
`allow_sandboxed_sessions = true` in the matching section.

### Streams and origins

The streams are WebSockets on the app origin, `/api/emulators/ws` and
`/api/desktop/ws`, behind the same login as the rest of the app:

- cross-origin upgrades are refused (403), so another site cannot open a
  stream with your cookie;
- they are never served on the separate render origin of the design canvas:
  that origin hosts untrusted pages without authentication, which is the
  opposite of what a stream of the host's screen needs;
- frames reach the page as images (JPEG or PNG bytes shown in an `<img>`),
  never as markup;
- input messages are typed (tap, swipe, text, key, scroll) and checked
  against the frame size; there is no "run a command" message.

## API

| Feature | Endpoint | Scope |
|---------|----------|-------|
| 3D models | `GET /api/workspace/raw?session=<key>&path=<path>` | `operator.read` |
| Emulators | `GET /api/emulators/devices`, WebSocket `/api/emulators/ws?device=<id>` | watch: read; control: admin |
| Desktop | `GET /api/desktop/windows`, WebSocket `/api/desktop/ws?window=<id>` | watch: read; control: admin + `allow_input` |
