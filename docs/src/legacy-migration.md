# Migrating from Moltis

Antre is a fork of [Moltis](https://github.com/moltis-org/moltis). An
existing Moltis install keeps working: Antre reads the old names and moves
what it owns on first start.

## What happens on first start

| Moltis | Antre | How |
|---|---|---|
| `~/.moltis/` | `~/.antre/` (`%LOCALAPPDATA%\Antre` on Windows) | moved, link left at `~/.moltis` |
| `~/.config/moltis/` | `~/.config/antre/` (`%APPDATA%\Antre` on Windows) | moved, link left at `~/.config/moltis` |
| `moltis.db` (+ `-wal`, `-shm`) | `antre.db` | renamed inside the data directory |
| `docs/moltis/GUIDELINES.md` | `docs/antre/GUIDELINES.md` | renamed inside the data directory |
| `moltis.toml` / `.yaml` / `.yml` / `.json` | `antre.*` | read as is, with a warning |
| `MOLTIS_*` environment variables | `ANTRE_*` | accepted, with a warning |
| `org.moltis.gateway` / `org.moltis.node` launchd agents, `moltis.service` / `moltis-node.service` systemd units | `ai.antre.*`, `antre*.service` | stopped and removed by `antre service install` / `antre node install` |
| Web UI `moltis-*` localStorage keys | `antre-*` | copied on first page load |
| PWA service worker caches `moltis-state` / `moltis-shell-*` | `antre-state` / `antre-shell-*` | push state copied when the new worker activates, old caches deleted |
| `__MOLTIS_SANDBOX_API_KEY` in the credential store | `__ANTRE_SANDBOX_API_KEY` | old entry deleted at startup; a new sandbox key is created |

Every step is logged at startup. Nothing is deleted or overwritten:

- a directory moves only when it is the default one in use (no
  `--data-dir`/`--config-dir` or `ANTRE_DATA_DIR`/`ANTRE_CONFIG_DIR`
  pointing elsewhere) and the new directory does not exist yet;
- the move is a rename, never a copy: if it fails (for instance the new path
  is on another filesystem), Antre keeps using the old directory;
- a file is renamed only when the new name is free;
- each move or rename appends a line to `.migrated-from-moltis` in the
  directory concerned.

On Windows the link is a symlink when Windows allows it (Developer Mode or
an elevated process), otherwise a directory junction. Earlier Antre versions
on Windows used `%USERPROFILE%\.antre` and `%USERPROFILE%\.config\antre`;
they move to `%LOCALAPPDATA%\Antre` and `%APPDATA%\Antre` the same way.

When both `antre.toml` and `moltis.toml` exist, `antre.toml` wins. When both
`ANTRE_X` and `MOLTIS_X` are set, `ANTRE_X` wins.

## What to update yourself

- **Environment and service files**: rename `MOLTIS_*` to `ANTRE_*`, and the
  `moltis` binary to `antre`. The Nix package still ships a `moltis`
  command that prints a warning and runs `antre`.
- **Config file**: rename `moltis.toml` to `antre.toml`. If a tool writes
  the file on every start (a NixOS `preStart`, a container entrypoint),
  change it there, then delete the old file: otherwise the stale copy keeps
  being written next to the new one.
- **Containers**: the image now runs as user `antre` with
  `HOME=/home/antre`. Mount your volumes at `/home/antre/.antre` and
  `/home/antre/.config/antre` instead of the `moltis` paths.
- **Proxmox VE containers**: a container created by the Moltis script keeps
  installing Moltis on `update`. Create a new one with the Antre script and
  copy the data over, see `deploy/proxmox/README.md`.
- **Metrics and log filters**: metric names and tracing targets now start
  with `antre`, so dashboards, alerts and `RUST_LOG` filters naming
  `moltis` need the new prefix.
- **Web UI**: browser-side preferences (theme, model, locale…) are copied
  once from their `moltis-*` keys on the first page load. You sign in again
  once, since the session cookie is now `antre_session`.

## Rolling back

Stop Antre, then undo what `.migrated-from-moltis` lists: remove the
`~/.moltis` symlink, move `~/.antre` back to `~/.moltis` (same for the
config directory), and rename `antre.db*` back to `moltis.db*`.

## What starts over

Antre has no native apps: the Moltis macOS, desktop and iOS apps have no
Antre version. Use the web UI, install it as a PWA on a phone
([Mobile PWA](mobile-pwa.md)), or try the Tauri shell (`apps/tauri`). Web UI
preferences and push subscriptions carry over (see the table above); remove
the old Moltis apps when you no longer need them.

Sandbox containers and images are now named `antre-*` with `ai.antre.*`
labels: the ones Moltis created are left alone and new ones are built.
Remove the old ones by hand (`docker ps -a --filter name=moltis-`,
`docker images 'moltis-*'`, or the podman equivalents).

The website, docs and install script now live at <https://antre-ai.github.io/>,
and the update checker reads the GitHub releases of `antre-ai/antre`.
