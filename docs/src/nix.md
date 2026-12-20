# Nix, NixOS, nix-darwin and Home Manager

The flake at the root of the repository provides packages, apps and modules:

| Output | What it is |
|--------|------------|
| `packages.<system>.default` (`antre`) | The gateway |
| `packages.<system>.courier` | Antre Courier, the push relay |
| `apps.<system>.default`, `apps.<system>.courier` | `nix run` entry points |
| `overlays.default` | Adds `pkgs.antre` and `pkgs.antre-courier` |
| `nixosModules.antre` (`default`) | Gateway as a systemd service |
| `nixosModules.courier` | Courier as a systemd service |
| `darwinModules.antre` (`default`) | Gateway as a launchd agent or daemon |
| `homeManagerModules.antre` (`default`) | Gateway as a per-user service |

Try it without installing anything:

```bash
nix run github:antre-ai/antre
```

Add the flake to yours:

```nix
{
  inputs.antre.url = "github:antre-ai/antre";
  inputs.antre.inputs.nixpkgs.follows = "nixpkgs";
}
```

## Configuration and secrets

All three modules take the same core options:

| Option | Default | Description |
|--------|---------|-------------|
| `enable` | `false` | |
| `package` | the flake's package | |
| `bind` | `127.0.0.1` | Address of the web UI, API and WebSocket listener |
| `port` | `13131` | |
| `settings` | `{ }` | Contents of `antre.toml`, see [Configuration Reference](configuration-reference.md) |
| `environmentFile` | `null` | `NAME=value` lines loaded into the environment |
| `environment` | `{ }` | Extra environment variables (not for secrets) |
| `extraPackages` | `[ ]` | Put on the gateway's `PATH`: tools the agent, MCP servers or external agents run on the host |
| `extraArgs` | `[ ]` | Extra `antre` arguments |

`settings` ends up in the Nix store, which every local user can read. Keep
secrets in `environmentFile`, a file outside the store (sops-nix, agenix, or
one you create with mode `0600`), and reference them from `settings` as
`${NAME}`: Antre substitutes them when it loads `antre.toml`. In Nix strings
write `"\${NAME}"` so Nix does not interpolate it.

When `settings` is non-empty, the module copies the rendered file to
`antre.toml` in the config directory on every start, replacing changes made
from the web UI. Leave `settings` empty to manage the configuration from the
web UI instead.

```nix
services.antre.settings = {
  identity.name = "Antre";
  user.timezone = "Europe/Paris";

  providers = {
    allow_claude_subscription_tokens = true;

    anthropic = {
      models = [ "claude-opus-5-5" ];
      # Never move from one subscription to the other by itself.
      automatic = "first";
      accounts = [
        { id = "personal"; label = "Personal"; setup_token = "\${CLAUDE_PERSONAL_TOKEN}"; }
        { id = "work"; label = "Work"; setup_token = "\${CLAUDE_WORK_TOKEN}"; }
      ];
    };

    kimi-code.accounts = [
      { id = "personal"; api_key = "\${KIMI_API_KEY}"; }
      { id = "work"; api_key = "\${KIMI_WORK_KEY}"; }
    ];

    custom-local = {
      base_url = "http://127.0.0.1:8080/v1";
      models = [ "qwen3-coder" ];
      fetch_models = false;
    };
  };

  failover.fallback_models = [
    "kimi-code::k3"
    { model = "anthropic::claude-opus-5-5"; account = "work"; }
  ];

  mcp.servers.searxng = {
    command = lib.getExe pkgs.mcp-searxng;
    env.SEARXNG_URL = "http://127.0.0.1:8888";
  };

  memory = {
    provider = "ollama";
    base_url = "http://127.0.0.1:11434/v1";
    model = "nomic-embed-text";
  };

  channels.signal.home = {
    account = "+15551234567";
    http_url = "http://127.0.0.1:8080";
    dm_policy = "allowlist";
    allowlist = [ "+15551234567" ];
  };
};
```

The keys of these [provider accounts](provider-accounts.md) are read from
`environmentFile` at every start, so they work after a reboot whatever the
state of the [vault](vault.md). Accounts added in the web UI stay in the
database and are not replaced by the module.

If a second key used to be a `custom-*` provider, replace its block with an
account that names it, and conversations keep working:

```nix
{ id = "work"; api_key = "\${KIMI_WORK_KEY}"; replaces = "custom-kimi-work"; }
```

## NixOS

```nix
{ inputs, ... }:
{
  imports = [ inputs.antre.nixosModules.default ];

  services.antre = {
    enable = true;
    environmentFile = "/run/secrets/antre.env";
    sandbox.podman.enable = true;
    reverseProxy = {
      enable = true;
      externalUrl = "https://antre.example.com";
    };
    settings = { /* … */ };
  };

  services.caddy = {
    enable = true;
    virtualHosts."antre.example.com".extraConfig = ''
      reverse_proxy 127.0.0.1:13131
    '';
  };
}
```

The service runs as the `antre` system user. Its home is `stateDir`
(`/var/lib/antre`), with the config in `config/` and the data (databases,
sessions, memory, logs) in `data/`.

NixOS-only options:

| Option | Default | Description |
|--------|---------|-------------|
| `user`, `group` | `antre` | Created by the module when left at the default |
| `stateDir` | `/var/lib/antre` | Must be under `/var/lib` (systemd `StateDirectory`) |
| `openFirewall` | `false` | Open `port`. Useless while `bind` is loopback |
| `reverseProxy.enable` | `false` | Serve plain HTTP (`ANTRE_NO_TLS`) and count no request as local (`ANTRE_BEHIND_PROXY`), so every client logs in |
| `reverseProxy.externalUrl` | `null` | Public URL, for links, OAuth redirects and passkeys (`ANTRE_EXTERNAL_URL`) |
| `sandbox.podman.enable` | `false` | Rootless Podman sandbox, see below |
| `cliWrapper` | `true` | Install an `antre` command that runs as the service user against the service's directories |

With `cliWrapper`, `antre auth reset-password` or `antre sessions list` in a
root or sudoer shell act on the running instance: the command re-runs itself
through `sudo -u antre`, with the service's directories and environment file.

### Sandbox

The unit is hardened (`ProtectSystem=strict`, `ProtectHome`, private `/tmp`,
`NoNewPrivileges`…). Commands the agent runs still need a sandbox, since a
prompt injection in a message or a web page becomes code execution:

- **Default: bubblewrap.** The module puts `bwrap` on the service's `PATH`
  and Antre picks the [OS sandbox](sandbox.md). It needs unprivileged user
  namespaces, which NixOS allows by default.
- **`sandbox.podman.enable = true`: rootless Podman.** Commands and the
  sandboxed browser run in containers owned by the `antre` user. The module
  enables `virtualisation.podman`, gives the user subordinate UID and GID
  ranges, delegates its cgroup, and drops the hardening options rootless
  Podman cannot run under (`NoNewPrivileges`, `RestrictSUIDSGID`,
  `PrivateDevices`, `ProtectControlGroups`).

MCP servers and external agents (`external_agents`) run in the service
itself, outside the sandbox: give them only the credentials they need.

### Push relay

```nix
{
  imports = [ inputs.antre.nixosModules.courier ];

  services.antre-courier = {
    enable = true;
    tokenSecretFile = "/run/secrets/courier-token-secret";
    trustForwardedFor = true;
    apns = {
      keyFile = "/run/secrets/AuthKey.p8";
      keyId = "ABC123DEFG";
      teamId = "TEAM123456";
      topic = "ai.antre.mobile";
    };
    fcm.serviceAccountFile = "/run/secrets/fcm.json";
  };
}
```

Courier runs with a dynamic user and reads its secret files as systemd
credentials, so they can stay owned by root. See
[Push Notifications](push-notifications.md) for what each option does.

## nix-darwin

```nix
{ inputs, ... }:
{
  imports = [ inputs.antre.darwinModules.default ];

  services.antre = {
    enable = true;
    user = "alice";
    environmentFile = "/Users/alice/.config/antre/secrets.env";
    extraPackages = [ pkgs.git pkgs.gh ];
    settings = { /* … */ };
  };
}
```

`mode` picks how launchd runs the gateway:

- **`agent`** (default): a launchd agent in the login session. It uses
  Antre's usual directories (`~/.config/antre`, `~/.antre`), so `antre` in a
  terminal talks to the same instance, and the macOS sandbox, Apple
  containers and the keychain work as they do for the user.
- **`daemon`**: a system daemon that runs as `user` from boot, without a
  login session. Directories default to `/var/lib/antre/config` and
  `/var/lib/antre/data`. Set `uid` to have the module create the account
  (and a group of the same name); otherwise it must exist.

The gateway's output goes to `logs/launchd.log` in the data directory.

## Home Manager

```nix
{ inputs, ... }:
{
  imports = [ inputs.antre.homeManagerModules.default ];

  services.antre = {
    enable = true;
    environmentFile = "${config.xdg.configHome}/antre/secrets.env";
    settings = { /* … */ };
  };
}
```

Linux gets a `systemd --user` service, macOS a launchd agent. `configDir`
(`~/.config/antre`) and `dataDir` (`~/.antre`) are exported in the session
too, so `antre` in a shell sees the same instance. On a Linux server, run
`loginctl enable-linger <user>` for the service to start without a login.

<!-- rebrand:keep-start -->
## Migrating from a hand-written Moltis module

`nixosModules.moltis`, `darwinModules.moltis` and `homeManagerModules.moltis`
still exist: they import the Antre module and accept `services.moltis.*`
with a deprecation warning. Rename the options to `services.antre` when you
can.

To keep an existing state tree, point the new module at it, then rename the
files as [Migrating an Existing Install](legacy-migration.md) describes:

```nix
services.antre = {
  enable = true;
  user = "moltis";
  group = "moltis";
  stateDir = "/var/lib/moltis";
};
```

The module expects `config/` and `data/` under `stateDir`. A custom user is
not created by the module: keep your `users.users.moltis` definition, with
`autoSubUidGidRange = true` for the Podman sandbox.
<!-- rebrand:keep-end -->

## Checks

`nix flake check` on Linux runs a NixOS VM test (`checks.<system>.nixos-module`)
that boots the gateway and Courier with the modules and checks that they
answer on their ports, that `antre.toml` is rendered and that the gateway
picks the bubblewrap sandbox inside its hardened unit. The `Nix` GitHub
workflow runs it when the flake or the modules change, and every night.

## Updating the hashes

`flake.nix` pins two fixed-output hashes: `cargoDeps` (every crate in
`Cargo.lock`, fetched once and shared by every Rust package)
and the `npmDeps` of `antre-web-assets` (`crates/web/ui/package-lock.json`).
After a change to either lockfile, the `Nix hashes` workflow fails and prints
the new value on its `got:` line; locally,
`nix build .#default.cargoDeps .#default.npmDeps` does the same. Put the new
value in `flake.nix`.

## Build time

Every Rust package (`antre`, `antre-courier`, the WASM tools) builds in two
derivations with [crane](https://github.com/ipetkov/crane): `<name>-deps`
compiles its dependencies and depends only on `Cargo.lock` and the
`Cargo.toml` files, then `<name>` compiles the package on top of it. The
package's source holds only the workspace crates it depends on and the files
it reads outside them (`nix/crate-source.nix`), so an edit to an unrelated crate
or to the docs rebuilds nothing. The web UI build sees only `crates/web/ui`,
`crates/web/src/assets` and the pages the server writes
(`crates/web/src/templates`, `crates/common/src/outside_page` and
`crates/common/templates`). The first build on a machine, and
any build after a `Cargo.lock` change, compiles everything; an update that
only touches Antre's own code reuses `antre-deps` from the store, as long as
the garbage collector has not removed it (`nix.gc` with `--delete-older-than`
can keep it from one update to the next).

Both override the release profile with 16 codegen units and no LTO, so a
4-core machine compiles in parallel; the official release binaries keep LTO.
