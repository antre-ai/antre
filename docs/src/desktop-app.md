# Desktop App (preview)

The Antre desktop app is the Tauri shell (`apps/tauri`): a native window
around the daemon's web UI, with a tray icon and native notifications. It is
not part of releases yet; build it from `apps/tauri` (see its `README.md`,
and [Installation](installation.md#desktop-shell) for the Windows
installers).

## Which daemon it shows

| Launch | Daemon |
|--------|--------|
| `antre-shell` | The server chosen in the app. At first **This computer**: the daemon configured in `~/.antre/antre.toml` when it already runs over plain HTTP, otherwise a sidecar on that same configuration |
| `antre-shell --sidecar [--isolated]` | Always a sidecar; `--isolated` gives it its own config and data directories |
| `antre-shell --remote https://host:13131` | A daemon on another machine, logged in by [device pairing](device-pairing.md) |

A sidecar listens on a free loopback port, is restarted with backoff when it
crashes, and stops when the app quits. Closing the window only hides it: the
agent keeps running until **Quit Antre** in the tray.

### Choosing a server

**Change Server…** in the tray opens the list of servers, like **Change
server** on the daemon's login page. **This computer** runs the daemon
here; **Add a server** adds a remote one (`https://` only, except on this
machine). The choice is remembered for the next launch, in `servers.json` in
the app's config directory, which holds no secret. A command line option wins
over it for that launch.

A sidecar that was started keeps running while another server is shown, so its
channels and scheduled tasks go on. Chat notifications come from the server on
screen only.

## Notifications

The app posts native notifications for:

- **Reply finished**: a reply in a chat started from the web UI ended. The
  title is the session's name, the body the start of the reply. Replies in
  channel sessions (Telegram, Slack, …) and cron runs are not notified.
- **Approval needed**: a command waits for approval. Short single-line
  commands (80 characters at most) get an **Approve** button; longer ones
  must be answered in the window, where the whole command is shown.
- **Daemon restarted / stopped**: the sidecar crashed and came back, or keeps
  crashing.

Chat and approval notifications are only posted while the window is hidden,
minimized or not focused. When it is in front, the web UI shows its own
toasts and approval cards instead, so nothing is shown twice.

Clicking a notification brings the window back and opens its session.
**Approve** resolves the request through the same `exec.approval.resolve`
call as the web UI's approval card, with the same checks on the daemon; when
it fails (the request was already answered, for example), a notification
says so.

### How the app listens

Pages served by the daemon get no access to the app's native APIs: a
compromised page must not drive the shell. The web UI therefore does not
post these notifications itself. The app opens its own WebSocket to the
daemon and subscribes to the `chat` and `exec.approval.requested` events,
reconnecting with backoff when the daemon restarts.

It authenticates with its own API key, labelled **Antre desktop
notifications** in **Settings › Authentication**, with the `operator.read` and
`operator.approvals` scopes only (no `operator.write`, no admin):

- For a daemon on this machine (attached or sidecar), the app creates the key
  on first launch by running `antre auth create-api-key`, which writes to the
  daemon's database directly. No password is asked: the app runs as the user
  who owns that database. The key is stored in the app's data directory
  (`event-keys/local.key`, or `isolated.key` for `--isolated`), readable by
  that user only.
- If the daemon rejects the key (its credentials were reset, or the key was
  revoked), the app creates a new one, once; a second rejection in a row
  turns chat notifications off until the next launch.
- For a remote daemon, the app uses the key in `ANTRE_API_KEY` when one is
  set. A remote window logged in by pairing gives the app no key, so it has
  no chat notifications.

A key revoked in **Settings › Authentication** is replaced the next time the app
connects. To turn the notifications off, turn off Antre's notifications in
the system settings.

### Limits

- Notifications stay in the notification center after the request is
  answered elsewhere: the app cannot remove them on macOS and Windows.
- The embedded gateway (`--embedded`, a build option for testing) has no
  chat notifications.
