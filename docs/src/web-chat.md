# Web Chat

The chat page of the web UI streams replies, shows each tool call the agent
makes, and lets you approve commands, edit earlier messages and queue
messages while a reply runs.

## Keyboard

| Key | Where | Effect |
|-----|-------|--------|
| Enter | Composer | Send (Shift+Enter for a new line); while a reply runs, queue it until the reply ends |
| Alt+Enter | While a reply runs | Send the message now, without stopping the reply (empty composer: the next queued one) |
| Cmd/Ctrl+Enter | While a reply runs | Stop the reply and send the message now (empty composer: the next queued one) |
| Esc | Recording or transcribing a voice note | Discard the note and restore the message box ([Voice](voice.md#voice-notes-in-the-web-chat)) |
| Esc | A menu or picker is open | Close it, and nothing else |
| Esc | Another text field, a terminal, or a browser or device you control | Belongs to it: it does not refuse a request or stop the reply |
| Esc | A command approval is pending, nothing typed in the composer | Deny |
| Esc | While a reply runs, and none of the above applies | Stop the reply |
| Esc Esc | Idle, empty composer | Pick an earlier message to edit |
| Enter / A | A command approval is pending, focus outside text fields | Allow once / always allow. Enter on a focused button or link, and both in an open menu or dialog, keep their usual effect |
| `/` | Composer | Slash command menu, with your [custom commands](commands.md#custom-commands): Enter runs a command without arguments, Tab inserts it |
| `@` | Composer | File and folder picker of the session's project; inserts `@relative/path` (see [Mentions](#mentions)) |
| ↑ / ↓ | Composer, caret at the start / end | Previous / next message you sent (per browser, last 200) |
| Ctrl+R | Composer | Search the messages you sent: type to filter, ↑ ↓ or Ctrl+R to move, Enter to use, Esc to close |
| Cmd/Ctrl+Shift+O | Anywhere | New session |
| Shift+Esc | Chat page | Focus the message box |
| Cmd/Ctrl+Shift+S | Chat page | Collapse or expand the sidebar to its icon rail (remembered per browser) |
| Cmd/Ctrl+B | Anywhere on desktop | Collapse or expand the sidebar |
| Alt+Shift+↓ / ↑ | Chat page | Next / previous session, in sidebar order |
| Alt+Shift+C | Chat page | Copy the last reply as Markdown |
| Cmd/Ctrl+K | Anywhere | Command palette |
| F8 | Chat page | Go to the last message shown by the app, such as the one with **Undo** |
| Cmd/Ctrl+/ | Anywhere | List these shortcuts |
| Cmd/Ctrl+Alt+0 | Chat page | Show or hide the side panes ([Side Panes](side-panes.md)) |
| Cmd/Ctrl+Alt+1…8 | Chat page | Show or hide the Terminal, Files, Changes, Browser, Side questions, Emulators, Desktop or Canvas pane (Emulators and Desktop where they are available) |
| Cmd/Ctrl+Alt+[ / ], W | Chat page | Previous or next pane tab; close the tab in front |

## Mentions

In a session bound to a project, `@` lists the project's files and folders
(the session's worktree when it has one), matched fuzzily on the path:
`@smr` finds `src/main.rs`. Ignored (`.gitignore`) and hidden entries are not
listed; folders end with `/`. In a session without a project, `@` alone first
asks which project to use, and binds the session to the one you pick.

When you send the message, every `@path` that names an existing file or
folder inside the project is resolved, and the model gets a note after your
text with each path's absolute location, kind and size, so it can read them
with its file tools. The note is not saved in the session. Paths that leave
the project, through `..` or a symlink, are ignored.

## Attachments

Paste images or files from the clipboard into the composer, drop them on the
composer or on the messages, or use the attach button. Each one shows in
the composer, above your text, images with a thumbnail, and can be removed with
its ✕ before sending. Images up to 5 MB go to the model inline; larger images and other
files are uploaded to the session as documents. Files over 20 MB are
skipped.

Files wait in the session where you added them, also while you look at another
one. A command such as `/context` runs at once and leaves them for your next
message. A message sent while the files of the one before it are still going up
waits in the queue and leaves after it; if the upload fails, both texts and the
files come back to the composer.

## When a reply fails

The error offers **Retry**, which sends your last message again (not when it had
files). When the provider refused the key, **See the account** opens it in the
settings. The time spent thinking and an interrupted reply are saved with the
message, so both are still shown after a reload.

## Context meter

The ring beside the send button fills with the share of the context window in
use. Click it for the same details as `/context`.

## Menus

Right-click (or long-press on a phone, or use the **…** button) a session,
a message or a tool card for its actions. On phones menus open as a sheet
from the bottom of the screen.

- **Sessions**: rename, pin, move to a project or a group, nest under
  another session or move back to the top level, fork, share, archive or
  unarchive, delete. A deleted session can be restored with
  **Undo** for ten seconds.
- **The chat title**: the same session actions plus a generated title, Markdown
  export, MCP tools on/off, and the debug and full-context views.
- **Messages**: copy, edit, fork from here; on replies, regenerate.
- **Tool cards**: copy the command or target, the output, the arguments;
  on file tools, show the file in the Files pane or open its diff.

## Layout

The left sidebar holds everything outside the conversation:

- the Antre logo, the host name of the machine it runs on and the connection
  status, **New session** and **Search** (the command palette, Cmd/Ctrl+K: the
  pages of the settings, sessions by name, and words in their messages);
- the session filters, the cron and archived buttons, then the session list;
- at the bottom, your account: its menu has the settings, the light / system /
  dark switch, links and, when a password or passkey is set, **Log out**.

The chat header starts with the session's agent, then its title. Click the
agent to give the session another one, and the title for the session menu.
When room is short, the texts of the header give way before the title: the
project, the branch and the permission mode become icons, then the agent its
avatar. With still less room, the permission mode, the sandbox and the changes go
to the session menu. On a phone the project is always there.

The sandbox chip opens a menu: run commands in the sandbox, or on the machine.
Where the chip of the sandbox image does not fit, the same menu also offers the
backend and the image.

### Organizing the session list

Sessions are shown by agent, then by project, then by date (**Today**,
**Yesterday**, **This week**, **Older**). A level appears only when it has
more than one value: with a single agent there are no agent headings, and
project headings appear once some session belongs to a project (the others
are under **No project**). Projects have no separate filter: a project
heading's **…** menu starts a new session in that project, and dragging a session
onto a project heading moves it to that project.

Pinned sessions come first, in a **Pinned** section. **New group** (above the
list) adds a section of your own; move a session into it from its menu
(**Move to a group…**, which can also create the group) or drag its row onto
the section. Dragging a row onto **Pinned** pins it; dragging it onto another
section unpins it. Pinned sessions and groups sit above the agent, project
and date headings, which then go under a **Sessions** section. A group's **…** menu renames it, moves it up or down, or
deletes it, which puts its sessions back with the ungrouped ones. Sub-sessions
(forks, proposed sessions) follow their parent.

A session row shows, left of its name, a state mark: a spinner while the
agent replies, an amber dot while a command waits for your approval, a red dot
when the last turn failed, an accent-colored dot when it has replies you have
not read.
On the right is the time of the last activity, or the number of unread
replies, with the name in bold. Cron sessions keep a clock icon and channel
sessions their channel's icon; sub-sessions are shown by their indentation.
Hovering the row, or reaching it with the keyboard, replaces the time with its
**…** menu, the same menu as a right-click. A touch screen always shows the
**…** beside the time; a long press opens the menu too.

A second line appears only when there is something to say:

- the command awaiting approval, why the last turn failed, or the tool
  running now with its main argument;
- the session's pull request: orange while it is a draft or CI runs, green
  once CI passed and it is approved, red when CI failed or changes were
  requested (with the number of comments since the agent's last reply),
  purple once merged;
- without a pull request, its worktree branch with the lines added and
  removed against the base branch and the commits not pushed yet;
- a cron session's next run;
- on a parent, **N sub-sessions · M running**, after the chevron that folds or
  unfolds them.

A reply counts as unread when no open browser was showing that session as it
arrived; opening the session resets the count, in every browser. A failure
stays on the row until a later turn of that session starts. Running and
failure states live in the gateway's memory and are gone after a restart.

The pull request line follows the PR watcher (polled every minute) and, for a
pushed worktree branch without a watch, a lookup on GitHub at most every ten
minutes; the branch line is refreshed when the list loads and after git
events, never on each render. RPC: `sessions.rows` returns `{ rows: { <key>:
{ activity, unreadReplies, git, nextRunAtMs } } }` for the sessions that have
something to show; changes arrive as `sessions.row` events.

**Nest under…** in a session's menu picks a new parent among the 20 most
recently active sessions; the session itself, its own sub-sessions and cron
sessions are not offered. **Move to top level** detaches it from its parent.
Other open clients update their sidebar at once. Over RPC, both are
`sessions.patch` with `parentSessionKey` (a session key, or `null` for the top
level); the server refuses an unknown parent, a cron session, and a parent
that is the session itself or one of its descendants.

Groups and pins are stored on the server (`session_groups` and
`session_placements` in `antre.db`), so every browser shows the same list;
pins made before were kept per browser and move to the server the first time
the page loads. Which sections are collapsed is remembered per browser.

Above the list, **All / Running / Unread** filter by status and, once some
session works on a git branch, a branch picker filters by branch.
Cron runs and archived sessions are kept out of this list and its filters.
Two buttons at the end of the filter row open them: the clock opens the cron
runs, its badge counting the runs you have not read; the archive box, shown
with the number of archived sessions, opens the archived list, which has a
search field. Each view has a back arrow to the everyday list (Escape in an
empty search field goes back too); an archived session is unarchived or
deleted from its **…** menu. A button is hidden while there is nothing to
show. Both views only see the sessions the sidebar has loaded.

RPC: `sessions.organization` returns `{ groups: [{ id, name, position }],
placements: { <key>: { groupId?, pinned } } }`; `sessions.groups.create`
`{ name }`, `.rename` `{ id, name }`, `.reorder` `{ id, position }`,
`.delete` `{ id }`; `sessions.move` `{ key, groupId | null }`;
`sessions.pin` `{ key, pinned }`. Changes are broadcast as a `session` event
of kind `organizationChanged`.

Collapse the sidebar to an icon rail with its button or Cmd/Ctrl+B; the
choice is remembered per browser. Settings opens as a full page with its
sections listed on the left.

On a phone the top bar has a menu button that opens the sidebar as a drawer,
the agent name and a new-chat button. Settings opens on its section list;
pick one to open it.

## Command approvals

When `tools.exec.approval_mode` asks for approval, the request appears above
the composer of the session that made it, with a countdown to the server's
timeout. Requests waiting in other sessions are counted in the toolbar badge
and marked in the session list.

- **Allow once** approves this request only.
- **Always allow** also adds the command to `tools.exec.allowlist` in
  `antre.toml`, so it runs without asking from then on. When the card shows
  **“Always allow” applies to**, pick the exact command or a wider pattern such as
  `npm run *` first. Dangerous commands have no Always allow button.
  **Settings › Authentication**, under **Always-allowed commands**, lists the
  entries and revokes them.
- **Deny** refuses it; the agent gets an error.

You can write and send your next message while a request waits: nothing typed
in the composer allows a command. On a low screen, such as a phone held
sideways, the request takes the place of the plan, the loop and the queue, then
of the thread and the goal, until it is answered.

A request answered elsewhere (another tab, a channel `/approve`) or timed out
disappears from every open page.

The **Permissions** control in the header sets the
[permission mode](permission-modes.md) of the session. In Auto a fast model
reviews each request first and only risky ones show a card, with the reason the
model gave. See
[Isolation and approvals](isolation-and-approvals.md#auto-permission-mode).

## Tool calls

Each call is one line: what it did, on what, and a short result (`+12 −3`
for an edit, the match count for a search, the exit code of a failed
command), with the elapsed time while it runs. Click a line to expand it:
edits show an inline diff, reads the file content, searches their matches,
MCP tools their arguments and result. Failed calls open themselves.
Documents, screenshots and maps a tool returns stay visible.

Consecutive calls are folded into one group line, open while they run.
`task_list` calls are summarized as a checklist pinned under the
conversation while a task is still open.

## Chapters, next step and proposed sessions

Three agent tools change how a long session reads. They change no state:
their calls are kept in the history like any tool call and the page draws
them in place of a tool card.

- **Chapters** (`mark_chapter` `{ title, summary? }`): the agent marks where
  the work moves to a new phase. Each chapter is a heading across the
  conversation, and a **Chapters** button floating at the top right lists
  them; picking one scrolls to it.
- **Next step** (`wrap_up` `{ recap, ask?, actions? }`): at the end of a turn
  with real work, a box under the last message gives a short recap and, when
  something waits on you, one question with one or two buttons. A button sends
  its label as your reply; a **commit** or **create_pr** button opens the
  Changes pane so you review and commit, or push and open the pull request,
  yourself. The box disappears while a reply runs; once you write again, it
  stays in the conversation as a one-line recap.
- **Proposed sessions** (`propose_session` `{ title, brief }`): the agent
  suggests a separate session for a self-contained follow-up. The card shows
  the title and the brief; **Start the session** creates a session under the
  current one (same model, project and agent) and sends it the brief as its
  first message, without the current conversation. You stay where you are;
  the card then shows the new session's state (running, done and unread,
  idle) and **Open the session**. Starting the same card again opens the session
  it already started.

RPC: `sessions.proposals` `{ key }` returns `{ started: { <toolCallId>:
<sessionKey> } }`; `sessions.start_proposal` `{ key, toolCallId }` returns
`{ sessionKey, created }`. Channels see neither the cards nor the box: they
get the agent's text reply as usual.

## Edit an earlier message, regenerate

Hover a message you sent and choose **Edit** (the pencil). The dialog asks
what to go back to, like `/rewind` in Claude Code:

- **Conversation and files** (the default when the agent changed files after
  that message): the message and everything after it are set aside as an
  earlier version (see below), the file changes made since are undone (from
  [checkpoints](checkpoints.md)), and its text returns to the composer so you
  can change it and send it.
- **Conversation only**: the same, but the files stay as they are.
- **Files only**: the file changes made since that message are undone and the
  conversation stays as it is.

Sending the edited text continues the same session from there. Attachments of
the edited message are not put back. Esc Esc with an empty composer lists your
messages to pick one.

On a reply, **Retry → Regenerate** drops the last reply and asks the same
question again. Both are refused while a reply is running.

### Versions of a message

An edit or a regeneration does not lose what it replaces: the replaced
message and everything after it are kept as an earlier version. Once the new
message is sent, ◀ 2/2 ▶ under it switches between the versions. Switching
swaps the whole conversation after that message, including the versions of
later messages inside it, so a choice made deeper down is kept when you come
back. Switching is refused while a reply is running. A regeneration keeps its
versions on the question it asked again, since that is where the
conversation diverges.

Only the version on screen is part of the session's history: it is what the
agent reads next turn, what channels see and what a fork copies. To keep
working on another version in its own session, switch to it first, then fork.
Switching also puts back the files the agent had written in that version:
before a version is set aside, every file the session's agent has changed is
snapshotted under it, and switching back undoes the current version's changes
and restores that snapshot. A version set aside before this existed, or whose
snapshot was pruned with old checkpoints, has none: switching to it leaves the
files alone and says so. Changes made outside the agent are not tracked.
Versions are stored in `antre.db` (`session_versions`), their file snapshots
under `data_dir()/checkpoints/code-states/`; clearing or deleting the session
removes them, and compacting a conversation drops the versions it rewrote.

RPC: `sessions.versions` `{ key }` returns
`{ groups: [{ anchor, positions, active, userRankFromEnd }] }`, where
`anchor` is the history index where the versions diverge.
`sessions.switch_version` `{ key, anchor, position, files? }` makes a version
the history. `sessions.truncate` `{ key, keep, files?, expect? }` keeps what it
removes as a version. `expect: { role?, createdAt?, usersAfter? }` describes the
message at `keep` as the client saw it (`sessions.rewind_points` gives each
point's `createdAt` and `usersAfter`); when the message there no longer matches,
the truncation is refused and nothing changes. A regeneration sends
`usersAfter: 0`, so it can only cut before the last user message. A `keep`
equal to the message count changes nothing, so a repeated request is harmless.
With `files: "restore"` (default `"keep"`), truncate undoes the removed turns'
file changes and switch_version swaps the files; both then return
`files: { restored, paths, errors, missingSnapshot }`. The web chat runs one
rewind of a conversation at a time.

A truncation or a switch rewrites the history file as a new file renamed over
the old one, and holds the session's transcript index meanwhile, so no read of
the session sees it half rewritten. The branch set aside is copied as JSON text
through the index and stored before the history file changes; the conversation
is never parsed whole.

## Sending while a reply runs

A message can be sent in three ways while a reply runs:

- **Enter**: the message waits in a tray above the composer, and is sent when
  the reply ends.
- **Send now** (Alt+Enter): the running reply gets the message between two of
  its steps, as guidance, and keeps going. It shows in the conversation,
  marked *Sent during the reply*, once the model has read it. If the reply
  ends before that, the message goes back to the front of the queue and is
  sent next. Only text can be sent this way; a message with attachments waits.
- **Stop and send** (Cmd/Ctrl+Enter): the reply stops and the message is
  answered now.

Each queued message has the same **Send now** and **Stop and send** buttons, and can be
edited (it goes back to the composer, ahead of any draft) or removed until it
is sent. With an empty composer, Alt+Enter and Cmd/Ctrl+Enter act on the next
queued message.

The tray says why the first message waits: the current reply, a provider
quota, or a stuck session being freed. Stop and send works even when the
session is stuck with no reply running: it frees the session and sends the
message (see [Stuck lanes heal](delivery.md#stuck-lanes-heal)). While a reply
waits for a provider quota, it ends that wait and sends the message. When a
provider refuses during a reply, the chat shows which one, why, and which
provider is tried next (see [Rate limits and quotas](rate-limits.md)).

## Rich content

Code blocks have a copy button. Mermaid code fences render as diagrams, and
TeX between `$$…$$`, `\[…\]`, `$…$` or `\(…\)` renders with KaTeX. Both
libraries load only when a reply contains a diagram or a formula.

## Background sessions

When a reply you started in another session finishes, a toast offers to open
it. Channel and cron sessions do not raise a toast.

## Browser tab

The tab title names the open session and its agent, for example
`Trip plan · Writer — Antre`. Pages without a session (settings, login,
onboarding) are titled `Antre`.

While the tab is in the background, the title starts with the number of
replies that arrived in any session, for example `(3) Trip plan · Writer —
Antre`. The count resets when you come back to the tab.

The icon is always the Antre logo. It gets a turquoise dot while the open
session's agent is replying, and an amber one while it waits for your
approval.

## Reconnecting

If the connection drops during a reply, the page reconnects and continues
the reply where it is, including the text streamed while it was offline.
