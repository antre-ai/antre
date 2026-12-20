# Side Panes

Next to the chat, the web UI can show panes for the session you are in:
**Terminal**, **Files**, **Changes**, **Browser** and **Side questions**,
**Emulators** and **Desktop** when the host offers them (see
[Previews](previews.md)), plus any pane a mod adds. The panes button in the chat toolbar shows or hides the
dock. The first time, the dock lists the panes it can open; pick one and it
becomes a tab.

Each pane is a tab. The **+** at the end of the tab strip lists every pane
with its shortcut; a pane that is already open is marked **Open**, and picking
it brings its tab to the front instead of opening a second one. Drag a tab to
reorder it, close it with its **×** (or a middle click), or right-click it (or press **…** at the end of the strip)
to close the others, close all, or move it. Closing the last tab leaves the dock
open on the list of panes.

Hiding the dock keeps its tabs: showing it again brings back the tab that was
in front. Each session remembers its tabs, their order, the tab in front and
whether the dock was shown (per browser), so switching chats brings back that
chat's own panes.

| Key | Effect |
|-----|--------|
| Cmd/Ctrl+Alt+0 | Show or hide the dock |
| Cmd/Ctrl+Alt+1 | Show or hide the Terminal |
| Cmd/Ctrl+Alt+2 | Show or hide the Files |
| Cmd/Ctrl+Alt+3 | Show or hide the Changes |
| Cmd/Ctrl+Alt+4 | Show or hide the Browser |
| Cmd/Ctrl+Alt+5 | Show or hide the Side questions |
| Cmd/Ctrl+Alt+6 | Show or hide the Emulators (when enabled) |
| Cmd/Ctrl+Alt+7 | Show or hide the Desktop (when enabled) |
| Cmd/Ctrl+Alt+8 | Show or hide the Canvas |
| Cmd/Ctrl+Alt+[ / ] | Previous or next tab |
| Cmd/Ctrl+Alt+W | Close the tab in front |

A pane shortcut opens the pane, or hides the dock when that pane is already
in front. On a focused tab, the left and right arrows (and Home/End) move
between tabs, Alt+Shift+arrows move the tab, and Delete closes it.

Drag the left edge of the dock (or focus it and use the arrow keys) to resize
it. On a phone the dock covers the screen; hide it to get back to the chat.

On a computer, **Full screen** makes the dock fill the window; Esc leaves it.

When the dock leaves less than 360 px to the conversation, the sidebar folds. It
comes back when you hide the dock. Open it again by hand and it stays.

The [design canvas](canvas.md) is a pane like the others. It opens by itself when
the agent makes a design.

## Where the panes look

Files, Changes and Terminal work in the session's workspace: its worktree
when it has one, otherwise the directory of the project bound to the chat.
A chat without a project uses `tools.fs.workspace_root` when it is set;
otherwise Files offers to pick a project (or to add one) and the terminal opens
in your home directory. The data directory (`~/.antre`, which holds keys and
databases) is never shown as a workspace.

## Terminal

Each tab is a shell in the session's workspace. Closing the pane or
reloading the page keeps the shell running; reopening the pane shows its
recent output again. Tabs are called **Terminal 1**, **Terminal 2**…, or
**Sandbox 1** for a shell in the session's sandbox. A shell stays where it was
started: when the session gets another project, each tab also says its folder.
Close a tab with its **×** to end its shell.

When the session runs in a container sandbox (Docker, Podman, Apple
Container), the terminal opens inside that container, in the sandbox's
working directory, so you see what the agent sees. Sandboxes without an
interactive shell (WASM, Firecracker, remote backends) get no terminal rather
than a host shell.

Right-click the terminal, or press its **…** button, to **Add the output to the
message** (the selection, or the last lines). The agent can also read the terminal itself
with the read-only `terminal_read` tool: it sees the recent output of the
session's own tabs, escape sequences removed, and cannot type.

Who may use it:

- password, passkey and local logins, and API keys with `operator.admin` (or
  without scopes), open terminals and type;
- API keys with only `operator.read` or `operator.write` watch the output;
- channel sessions (Telegram, Slack…) have no terminal;
- `server.terminal_enabled = false` (or `ANTRE_TERMINAL_DISABLED=1`) turns
  session terminals off together with **Settings › Terminal**.

## Files

A tree of the workspace, one folder level at a time. `.git` and session
worktrees are hidden, and the `[tools.fs]` `allow_paths` / `deny_paths`
lists apply exactly as they do to the agent's file tools: a denied file is
neither listed nor readable. Paths are resolved inside the workspace without
following symbolic links, so a link pointing outside it cannot be opened.

Click a file to read it with syntax highlighting (up to 512 KiB; binary files
are not shown). 3D models (`.glb`, `.gltf`, `.obj`, `.stl`, `.fbx`) open in a
3D viewer instead: see [Previews](previews.md). Right-click a file, or press its **…** button, to mention it in the chat
(`@path`) or copy its path. Files the agent changed in this session carry the
letter of the change (`M` modified, `A` added, `D` deleted) and a **View the diff**
button.

From the chat, right-click a `Read`, `Write` or `Edit` tool card and choose
**Show in Files** to reveal its file, or **View the diff** to see its changes.

## Changes

What the agent changed in this session: for each file its auto-checkpoints
recorded, the state before the first change of the session compared to the
file on disk now. Files that ended up unchanged are left out. The list
refreshes when a reply ends, when you reopen the pane and with its **Refresh**
button.

Click a line number in a diff (or tap the line on a touch screen) to comment on
that line. Comments collect at
the bottom of the pane; the button under them (**Send 2 comments to the agent**, for example)
sends them as one message with the file, line and code of each, so the agent can address them in one turn. A
comment follows its line when the agent edits the file again; when the line is
gone, the comment stays above the diff with the code it was about. **Discard**
asks before it drops them all.

The pane only shows changes made through the agent's file tools (they are
what checkpoints record). Edits you or a shell command make outside those
tools are not listed. The pane's **Git** view shows the repository's own
status, with staging, commits, push and pull requests: see
[Git Workflow](git-workflow.md).

## Browser

A live view of the browser the agent's `browser` tool uses in this chat,
streamed from Chrome over the DevTools screencast. The view is passive:
**Take control** forwards your clicks, scrolling and keys to the page and
shows the address bar, back, forward and reload. The address bar only
opens `http`, `https` and `about:blank` addresses. When the connection is lost,
**Reconnect** brings the view back.

While you have control, the agent's browser actions in this chat are paused:
each one waits up to two minutes for you to hand control back, then goes on
with a note that the page may have changed. If you keep control longer, the
action returns a "paused" result asking the agent to wait for you instead of
retrying or reaching the page another way. **Hand back** gives control back;
closing the pane, the tab or losing the connection does too, so a forgotten
takeover never blocks the agent for good. Other chats' browsers are not
affected.

Controlling follows the same rule as typing in a terminal (full access or
`operator.admin`); other identities only watch. The pane shows a notice
until the agent opens a browser in the chat, and another when browser
support is turned off (`tools.browser.enabled = false`).

## API

| Pane | Endpoint | Scope |
|------|----------|-------|
| Files | RPC `workspace.list`, `workspace.read` (`sessionKey`, `path`); `GET /api/workspace/raw?session=<key>&path=<path>` for 3D models | `operator.read` |
| Changes | RPC `changes.list`, `changes.diff` (`sessionKey`, `path`: absolute path from the list) | `operator.read` |
| Terminal | `GET/POST/DELETE /api/terminal/session/tabs?session=<key>[&tab=<id>]`, WebSocket `/api/terminal/session/ws?session=<key>&tab=<id>` | watch: read; open, close, type: admin |
| Browser | WebSocket `/api/browser/view/ws?session=<key>` | watch: read; control: admin |

WebSockets accept same-origin upgrades only.

## Panes from mods

The panes register through the `pane` extension point of the mods SDK
(`crates/web/ui/src/contrib/panes.ts`): ids `core/pane.terminal`,
`core/pane.files`, `core/pane.changes`, `core/pane.browser`,
`core/pane.emulators` and `core/pane.desktop`. Mods will
add panes with their own `<mod-id>/<name>` ids through the same registry
once mod UI views ship; see [Mods](mods.md).
