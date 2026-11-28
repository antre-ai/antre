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

  isDaemon = cfg.mode == "daemon";

  inherit (cfg) configDir dataDir;
  logDir = "${dataDir}/logs";
  home = if isDaemon then dirOf dataDir else "/Users/${cfg.user}";

  launcher = common.launcher {
    inherit cfg configDir dataDir;
    environmentExtra = lib.optionalAttrs isDaemon { HOME = home; };
  };

  serviceConfig = {
    ProgramArguments = [ "${launcher}" ];
    RunAtLoad = true;
    KeepAlive = true;
    ThrottleInterval = 5;
    StandardOutPath = "${logDir}/launchd.log";
    StandardErrorPath = "${logDir}/launchd.log";
    WorkingDirectory = dataDir;
  };
in
{
  options.services.antre = common.gatewayOptions // {
    enable = mkEnableOption "the Antre gateway";

    mode = mkOption {
      type = types.enum [
        "agent"
        "daemon"
      ];
      default = "agent";
      description = ''
        `agent`: a launchd agent in the session of `user` (macOS sandbox,
        keychain and Apple containers work as they do for that user).
        `daemon`: a system daemon running as `user` from boot, without a
        login session.
      '';
    };

    user = mkOption {
      type = types.str;
      example = "alice";
      description = ''
        Account the gateway runs as. In `daemon` mode the module creates it
        when `uid` is set; otherwise it must exist.
      '';
    };

    uid = mkOption {
      type = types.nullOr types.int;
      default = null;
      example = 530;
      description = ''
        `daemon` mode: create `user` (and a group of the same name) with
        this UID and GID. nix-darwin only manages accounts with a fixed ID.
      '';
    };

    configDir = mkOption {
      type = types.str;
      default = if isDaemon then "/var/lib/antre/config" else "/Users/${cfg.user}/.config/antre";
      defaultText = lib.literalExpression ''if mode == "daemon" then "/var/lib/antre/config" else "/Users/''${user}/.config/antre"'';
      description = ''
        Directory of `antre.toml`. The agent default is Antre's own, so a
        plain `antre` in a terminal sees the same instance.
      '';
    };

    dataDir = mkOption {
      type = types.str;
      default = if isDaemon then "/var/lib/antre/data" else "/Users/${cfg.user}/.antre";
      defaultText = lib.literalExpression ''if mode == "daemon" then "/var/lib/antre/data" else "/Users/''${user}/.antre"'';
      description = ''
        Databases, sessions, memory and logs. launchd writes the gateway's
        output to `logs/launchd.log` in it.
      '';
    };
  };

  config = mkIf cfg.enable (
    lib.mkMerge [
      {
        assertions = [
          {
            assertion = cfg.environmentFile == null || !lib.hasPrefix builtins.storeDir cfg.environmentFile;
            message = "services.antre.environmentFile must not be in the Nix store: it holds secrets.";
          }
          {
            assertion = cfg.uid == null || isDaemon;
            message = "services.antre.uid only applies to mode = \"daemon\".";
          }
        ];

        environment.systemPackages = [ cfg.package ];

        # launchd opens the log file before the launcher runs. Created as
        # the user, so a missing ~/.config does not end up owned by root.
        system.activationScripts.postActivation.text =
          lib.optionalString isDaemon ''
            mkdir -p ${lib.escapeShellArg home}
            chown ${lib.escapeShellArg cfg.user} ${lib.escapeShellArg home}
          ''
          + ''
            /usr/bin/sudo -u ${lib.escapeShellArg cfg.user} -- /bin/mkdir -p -m 0700 ${
              lib.escapeShellArgs [
                configDir
                dataDir
                logDir
              ]
            }
          '';
      }

      (mkIf isDaemon {
        launchd.daemons.antre.serviceConfig = serviceConfig // {
          Label = "ai.antre.gateway";
          UserName = cfg.user;
          GroupName = if cfg.uid != null then cfg.user else "staff";
        };
      })

      (mkIf (!isDaemon) {
        launchd.user.agents.antre.serviceConfig = serviceConfig // {
          Label = "ai.antre.gateway";
          ProcessType = "Interactive";
        };
      })

      (mkIf (isDaemon && cfg.uid != null) {
        users.users.${cfg.user} = {
          inherit (cfg) uid;
          gid = cfg.uid;
          inherit home;
          createHome = false;
          shell = "/usr/bin/false";
          isHidden = true;
          description = "Antre gateway";
        };
        users.groups.${cfg.user} = {
          gid = cfg.uid;
          members = [ cfg.user ];
        };
        users.knownUsers = [ cfg.user ];
        users.knownGroups = [ cfg.user ];
      })
    ]
  );
}
