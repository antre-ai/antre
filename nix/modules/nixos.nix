{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  inherit (lib)
    mkEnableOption
    mkIf
    mkOption
    types
    ;

  cfg = config.services.antre;
  common = import ./common.nix { inherit self lib pkgs; };

  configDir = "${cfg.stateDir}/config";
  dataDir = "${cfg.stateDir}/data";

  usePodman = cfg.sandbox.podman.enable;

  environment =
    common.gatewayEnvironment { inherit cfg configDir dataDir; }
    // {
      HOME = cfg.stateDir;
    }
    // lib.optionalAttrs cfg.reverseProxy.enable {
      # Every request comes from the proxy on loopback: never let one pass as
      # local, which would skip the login.
      ANTRE_BEHIND_PROXY = "true";
      ANTRE_NO_TLS = "true";
    }
    // lib.optionalAttrs (cfg.reverseProxy.externalUrl != null) {
      ANTRE_EXTERNAL_URL = cfg.reverseProxy.externalUrl;
    }
    // lib.optionalAttrs usePodman {
      # Podman's storage and runtime state, as deploy/antre-podman.conf.
      XDG_DATA_HOME = "${cfg.stateDir}/.local/share";
      XDG_CONFIG_HOME = "${cfg.stateDir}/.config";
      XDG_RUNTIME_DIR = "/run/antre";
      # The service has no systemd user session: `podman build` fails on
      # sd-bus without these, so the sandbox image never builds.
      CONTAINERS_CONF_OVERRIDE = toString (
        common.tomlFormat.generate "antre-containers.conf" {
          engine = {
            cgroup_manager = "cgroupfs";
            events_logger = "file";
          };
        }
      );
    };

  # Run the CLI against the service's directories, as the service user.
  # sudo keeps the caller's cwd, which may be unreadable for that user.
  cliWrapper = pkgs.symlinkJoin {
    name = "antre-cli";
    paths = [ cfg.package ];
    nativeBuildInputs = [ pkgs.makeWrapper ];
    postBuild = ''
      rm $out/bin/antre
      makeWrapper ${lib.getExe cfg.package} $out/bin/antre \
        --run 'if [ "$(id -un)" != ${lib.escapeShellArg cfg.user} ]; then exec /run/wrappers/bin/sudo -u ${lib.escapeShellArg cfg.user} -- "$0" "$@"; fi' \
        --run 'if ! [ -r . ] || ! [ -x . ]; then cd ${lib.escapeShellArg cfg.stateDir}; fi' \
        ${
          lib.optionalString (
            cfg.environmentFile != null
          ) "--run 'set -a; . ${lib.escapeShellArg cfg.environmentFile}; set +a'"
        } \
        --set-default HOME ${lib.escapeShellArg cfg.stateDir} \
        --set-default ANTRE_CONFIG_DIR ${lib.escapeShellArg configDir} \
        --set-default ANTRE_DATA_DIR ${lib.escapeShellArg dataDir}
    '';
  };

  hardening = {
    PrivateTmp = true;
    ProtectSystem = "strict";
    ProtectHome = true;
    ProtectKernelModules = true;
    ProtectClock = true;
    ProtectProc = "invisible";
    RestrictRealtime = true;
    LockPersonality = true;
    UMask = "0077";
  }
  # ProtectKernelTunables, ProtectKernelLogs and ProtectHostname stay off:
  # their overmounts on /proc make the kernel refuse the procfs that
  # bubblewrap and Podman mount for each sandboxed command. Rootless Podman
  # also needs setuid newuidmap/newgidmap, cgroup delegation and /dev/fuse.
  // lib.optionalAttrs (!usePodman) {
    NoNewPrivileges = true;
    RestrictSUIDSGID = true;
    PrivateDevices = true;
    ProtectControlGroups = true;
  };
in
{
  options.services.antre = common.gatewayOptions // {
    enable = mkEnableOption "the Antre gateway";

    user = mkOption {
      type = types.str;
      default = "antre";
      description = ''
        User the gateway runs as. The module creates it when left at the
        default.
      '';
    };

    group = mkOption {
      type = types.str;
      default = "antre";
      description = "Group the gateway runs as.";
    };

    stateDir = mkOption {
      type = types.strMatching "/var/lib/[^/].*";
      default = "/var/lib/antre";
      description = ''
        Home of the service user, created by systemd. Antre's config lives in
        `config/` (`antre.toml`), its databases, sessions, memory and logs
        in `data/`.
      '';
    };

    openFirewall = mkOption {
      type = types.bool;
      default = false;
      description = "Open `port` in the firewall. Pointless with `bind` on loopback.";
    };

    reverseProxy = {
      enable = mkEnableOption ''
        running behind a reverse proxy that terminates TLS (Caddy, nginx,
        Traefik). Antre serves plain HTTP and treats no request as local, so
        every client must log in'';

      externalUrl = mkOption {
        type = types.nullOr types.str;
        default = null;
        example = "https://antre.example.com";
        description = ''
          Public URL clients reach the gateway at, used for links, OAuth
          redirects and passkeys.
        '';
      };
    };

    sandbox.podman.enable = mkEnableOption ''
      rootless Podman for the sandbox: commands and the browser of each
      session run in containers owned by the service user. Enables
      `virtualisation.podman`, gives the user subordinate UID/GID ranges and
      relaxes the unit hardening that rootless Podman cannot run under'';

    cliWrapper = mkOption {
      type = types.bool;
      default = true;
      description = ''
        Install an `antre` command that runs as the service user, with the
        service's directories and environment file, so `antre sessions`,
        `antre auth reset-password` and the like act on the running instance.
      '';
    };
  };

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion = cfg.environmentFile == null || !lib.hasPrefix builtins.storeDir cfg.environmentFile;
        message = "services.antre.environmentFile must not be in the Nix store: it holds secrets.";
      }
    ];

    users.users = mkIf (cfg.user == "antre") {
      antre = {
        isSystemUser = true;
        inherit (cfg) group;
        home = cfg.stateDir;
        autoSubUidGidRange = usePodman;
      };
    };
    users.groups = mkIf (cfg.group == "antre") { antre = { }; };

    virtualisation.podman.enable = mkIf usePodman true;

    networking.firewall.allowedTCPPorts = mkIf cfg.openFirewall [ cfg.port ];

    environment.systemPackages = mkIf cfg.cliWrapper [ cliWrapper ];

    systemd.services.antre = {
      description = "Antre gateway";
      wantedBy = [ "multi-user.target" ];
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];
      startLimitIntervalSec = 60;
      startLimitBurst = 5;

      inherit environment;
      # bash for `sh -c`, bubblewrap for the OS sandbox (used when Podman is
      # off). /run/wrappers first: rootless Podman needs the setuid
      # newuidmap and newgidmap, not shadow's plain copies.
      path =
        lib.optionals usePodman [
          "/run/wrappers"
          config.virtualisation.podman.package
        ]
        ++ [
          pkgs.bash
          pkgs.bubblewrap
        ]
        ++ cfg.extraPackages;

      preStart = common.prepareDirs {
        inherit (cfg) settings;
        inherit configDir dataDir;
      };

      serviceConfig =
        hardening
        // {
          User = cfg.user;
          Group = cfg.group;
          StateDirectory = lib.removePrefix "/var/lib/" cfg.stateDir;
          StateDirectoryMode = "0700";
          WorkingDirectory = cfg.stateDir;
          ReadWritePaths = [ cfg.stateDir ];
          ExecStart = lib.escapeShellArgs ([ (lib.getExe cfg.package) ] ++ common.gatewayArgs cfg);
          Restart = "on-failure";
          RestartSec = 5;
          KillMode = "mixed";
          TimeoutStopSec = 30;
        }
        // lib.optionalAttrs (cfg.environmentFile != null) {
          EnvironmentFile = cfg.environmentFile;
        }
        // lib.optionalAttrs (cfg.port < 1024) {
          AmbientCapabilities = [ "CAP_NET_BIND_SERVICE" ];
          CapabilityBoundingSet = [ "CAP_NET_BIND_SERVICE" ];
        }
        // lib.optionalAttrs usePodman {
          Delegate = true;
          RuntimeDirectory = "antre";
          RuntimeDirectoryMode = "0700";
          RuntimeDirectoryPreserve = true;
        };
    };
  };
}
