# Git Workflow

A chat bound to a project that is a git repository gets the usual git
workflow in the web UI: see the branch and its status, stage files or single
hunks, commit, push the session branch, open a pull request and follow its
checks, rebase on the base branch, and remove the session worktree.

Everything runs in the session's repository: its worktree when it has one
(created when the project has `auto_worktree` enabled), otherwise the project directory.

## Where it lives

- **Header chip.** The chat toolbar shows the branch, a dot when the working
  tree has uncommitted changes, and, when the branch has a pull request, its
  number, state and the result of its checks. Click it to open the Git view.
- **Changes pane, Git view.** The [Changes pane](side-panes.md#changes) has
  two views: *Agent edits* (what the agent's file tools changed) and *Git*
  (the repository's index and working tree).

## Staging and committing

The Git view lists **Staged** and **Changes** (unstaged and untracked) files.
The **+** and **−** buttons stage or unstage a file; *Stage all* and
*Unstage all* do every file of a list. Click a file to see its diff: each
block of changed lines has its own **Stage the block** or **Unstage the block**
button. When the file
changed since the diff was loaded, the action is refused and the diff
reloads, so a block is never applied to the wrong lines. A new file shows its
whole content as added lines; a binary file, an empty one and one above 512 KB
say so instead.

Under **Changes**, a tracked file has a button that discards its unstaged
changes, so that it goes back to its staged (or committed) content, and a new
file has a bin that deletes it. Both ask for confirmation. Staged changes are kept,
and discarded changes cannot be recovered.

When something changed, type a message and press **Commit** (or
Cmd/Ctrl+Enter). **Draft with the
agent** asks the session's model for a message from the staged diff, the
repository's recent commit subjects and your recent requests in the chat; the
text lands in the box for you to edit, nothing is committed until you click. If
you typed something meanwhile, your text is kept and the draft is offered
beside it.
Commits run `git commit` with your git configuration, so hooks and commit
signing apply as in a terminal.

## Push, rebase and pull requests

The Git view puts one button forward at a time, the next step of the branch:
commit, push, open the pull request, then archive the session. The button of a
step that has to wait says why when you point at it, tap it or focus it.

- **Push** pushes the session branch to `origin` and sets it as upstream.
  Shared branches (`main`, `master`, `develop`, `trunk`) are never pushed or
  rebased from here. After a rebase rewrote a branch that was already pushed,
  the button becomes **Force push**, asks for confirmation and uses
  `--force-with-lease`, so it fails if someone else pushed in the meantime.
- **Rebase on `<base>`** fetches the base branch from `origin` and rebases on
  it. It never merges. If the rebase conflicts, it is aborted, the branch is
  left as it was and the conflicting files are listed: ask the agent to
  resolve them, or do it in the Terminal pane. The working tree must have no
  uncommitted changes.
- **Pull request.** Once the branch is pushed, the Git view offers a form
  (title, description, base branch, draft). **Draft with the agent** fills the
  title and description from the branch's commits and diff. **Create the
  pull request** opens it on GitHub; afterwards the view and the header chip show
  its state (open, draft, merged, closed) and its checks. Checks that are
  still running are refreshed every minute while the page is visible.

### GitHub token

Pull requests and checks use the GitHub REST API with your token, looked up
the way the `gh` CLI does:

1. `GH_TOKEN`, then `GITHUB_TOKEN`, in **Settings › Environment variables**;
2. the same variables in the server's environment;
3. `gh auth token --hostname <host>`, if `gh` is installed and logged in.

For a GitHub Enterprise Server remote, the variables are
`GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN`, and the API is
`https://<host>/api/v3`. The same token authenticates pushes and fetches to
an HTTPS `origin`; it is passed to git through environment variables, never
on the command line, and removed from error messages. SSH remotes use your
SSH agent as usual.

## Following a pull request

Once a session opens a pull request (or the Git view finds one for the
session branch), the server watches it every minute until it is merged or
closed:

- **Checks and comments live in the session.** The Git view lists the
  checks of the last commit and the latest review comments (inline, in the
  conversation, and review summaries), with a warning when the pull request
  has conflicts with its base branch.
- **Auto-fix**, a switch per pull request in the Git view, off by default.
  - Off: a CI failure, a merge conflict or new review comments are posted in
    the chat as a notice, once each.
  - On: each of them starts a turn in the session that asks the agent to fix
    it on the session branch, push with `git_push`, answer review comments
    with `pr_reply`, and report what it did. The agent never merges the pull
    request and cannot push the base branch. A busy session gets the turn on
    the next check. After 10 turns on the same pull request auto-fix turns
    itself off; turning it back on gives it 10 more.
- **Wrap-up.** When the pull request is merged or closed, a line says so in
  the chat and the Git view offers **Archive the session**.

Comments the agent posts carry a hidden marker, so its own replies never
start another turn.

### The agent's outward actions

`git_push` and `pr_reply` are the agent's only ways to act outside the
machine on its pull request. They follow the session's permission mode, as
an outward action: asked to the user in *default* and *accept edits*,
judged by the review model in *auto*, run without asking in *bypass*, and
refused in *plan* mode. `git_push` refuses shared branches (`main`,
`master`, `develop`, `trunk`) and only pushes the session branch, with
`--force-with-lease` after a rebase.

## Deleting the worktree

The **…** button next to the branch, in a session that has a worktree, offers:

- **Delete the worktree, keep the branch**;
- **Delete the worktree and its branch**: commits that were not pushed are
  lost.

Both ask for confirmation, and warn when uncommitted changes would be lost.
The session stays; its panes and tools fall back to the project directory.

## Who can do what

From the UI, pushing, opening a pull request and removing a worktree run
only on a click. The agent drafts commit messages and pull requests; it can
push and answer review comments only through `git_push` and `pr_reply`,
under the session's permission mode (see above). It never opens, merges or
closes a pull request.

| RPC | Scope |
|-----|-------|
| `git.status`, `git.diff`, `git.pr` | `operator.read` |
| `git.stage`, `git.unstage`, `git.hunk`, `git.commit`, `git.draft`, `git.rebase`, `git.pr.autofix` | `operator.write` |
| `git.push`, `git.pr.create`, `git.discard`, `git.worktree.remove` | `operator.admin` |

Paths sent to `git.stage`, `git.unstage`, `git.discard`, `git.diff` and `git.hunk` must be
relative to the repository, without `..`; they are passed to git as literal
pathspecs.
