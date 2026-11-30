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
- **Changes pane, Git tab.** The [Changes pane](side-panes.md#changes) has
  two views: *Agent edits* (what the agent's file tools changed) and *Git*
  (the repository's index and working tree).

## Staging and committing

The Git view lists **Staged** and **Changes** (unstaged and untracked) files.
The **+** and **×** buttons stage or unstage a file; *Stage all* and
*Unstage all* do every file of a list. Click a file to see its diff: each
hunk has its own **Stage hunk** or **Unstage hunk** button. When the file
changed since the diff was loaded, the action is refused and the diff
reloads, so a hunk is never applied to the wrong lines.

Type a message and press **Commit** (or Cmd/Ctrl+Enter). **Draft with the
agent** asks the session's model for a message from the staged diff, the
repository's recent commit subjects and your recent requests in the chat; the
text lands in the box for you to edit, nothing is committed until you click.
Commits run `git commit` with your git configuration, so hooks and commit
signing apply as in a terminal.

## Push, rebase and pull requests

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
  title and description from the branch's commits and diff. **Create pull
  request** opens it on GitHub; afterwards the view and the header chip show
  its state (open, draft, merged, closed) and its checks. Checks that are
  still running are refreshed every minute while the page is visible.

### GitHub token

Pull requests and checks use the GitHub REST API with your token, looked up
the way the `gh` CLI does:

1. `GH_TOKEN`, then `GITHUB_TOKEN`, in **Settings > Environment**;
2. the same variables in the server's environment;
3. `gh auth token --hostname <host>`, if `gh` is installed and logged in.

For a GitHub Enterprise Server remote, the variables are
`GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN`, and the API is
`https://<host>/api/v3`. The same token authenticates pushes and fetches to
an HTTPS `origin`; it is passed to git through environment variables, never
on the command line, and removed from error messages. SSH remotes use your
SSH agent as usual.

## Removing the worktree

The branch menu (**…**) of a session that has a worktree offers:

- **Remove the worktree, keep the branch**;
- **Discard the worktree and its branch**: commits that were not pushed are
  lost.

Both ask for confirmation, and warn when uncommitted changes would be lost.
The session stays; its panes and tools fall back to the project directory.

## Who can do what

The agent can draft commit messages and pull requests, but it never pushes,
opens a pull request or removes a worktree through this feature: those
actions run only from a click in the UI.

| RPC | Scope |
|-----|-------|
| `git.status`, `git.diff`, `git.pr` | `operator.read` |
| `git.stage`, `git.unstage`, `git.hunk`, `git.commit`, `git.draft`, `git.rebase` | `operator.write` |
| `git.push`, `git.pr.create`, `git.worktree.remove` | `operator.admin` |

Paths sent to `git.stage`, `git.unstage`, `git.diff` and `git.hunk` must be
relative to the repository, without `..`; they are passed to git as literal
pathspecs.
