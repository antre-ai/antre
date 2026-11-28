# Proxmox VE LXC container

These scripts create a Debian 13 LXC container running Antre on a Proxmox VE
host. They follow the [community-scripts](https://community-scripts.org)
layout and run on its shared engine (`community-scripts/core`), so they can be
submitted there later without changes beyond the URL on the second line of
`ct/antre.sh`.

| File | Runs on | Purpose |
|------|---------|---------|
| `ct/antre.sh` | Proxmox host | Asks for container settings, creates the container, prints the URL, setup code and CA certificate location. Also the update script. |
| `install/antre-install.sh` | Inside the container | Installs the latest `.deb` from the `antre-ai/antre` GitHub releases, optionally Docker, and the `antre` systemd service. |
| `json/antre.json` | community-scripts website | Metadata for a future submission. |

## Install

On the Proxmox VE host, as root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/antre-ai/antre/main/deploy/proxmox/ct/antre.sh)"
```

The main installer does the same when it detects a Proxmox VE host, or with
`--method=proxmox`.

The script needs a published Antre release: it installs the `.deb` attached to
the latest GitHub release.

## In the container

- Service: `systemctl status antre`, logs with `journalctl -u antre`.
- Config: `/etc/antre` (`antre.toml`, `certs/ca.pem`). Data: `/var/lib/antre`.
- Web UI: `https://<container-ip>:13131`. The CA certificate is served at
  `http://<container-ip>:13132/certs/ca.pem`.
- The setup code is printed at the end of the install, and in the service
  logs (`journalctl -u antre | grep "setup code"`).

## Update

Run `update` inside the container. It reads the URL of this directory from
`/usr/bin/update`, written at install time, and installs the latest release
when it is newer than the installed one.

## Testing a branch

Both the helper and the engine take the script location from
`_CS_DEFAULT_URL` (or `COMMUNITY_SCRIPTS_URL`), so a branch can be tested
end to end:

```bash
export COMMUNITY_SCRIPTS_URL=https://raw.githubusercontent.com/antre-ai/antre/<branch>/deploy/proxmox
bash -c "$(curl -fsSL "$COMMUNITY_SCRIPTS_URL/ct/antre.sh")"
```

With the main installer, set `ANTRE_PROXMOX_SCRIPTS_URL` to the same URL.

<!-- rebrand:keep-start -->
## Containers created for Moltis

Containers created by the Moltis script keep running Moltis, and their
`update` command keeps pulling Moltis releases. To move to Antre, create a new
container with this script and copy the data over (`~/.moltis` and
`~/.config/moltis` of the old container to `/var/lib/antre` and `/etc/antre`);
Antre reads the old file names, see [Migrating from Moltis](../../docs/src/legacy-migration.md).
<!-- rebrand:keep-end -->
