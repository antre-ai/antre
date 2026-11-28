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

  inherit (cfg) configDir dataDir;
  isDarwin = pkgs.stdenv.hostPlatform.isDarwin;
  launcher = common.launcher { inherit cfg configDir dataDir; };
in
{
  options.services.antre = common.gatewayOptions // {
    enable = mkEnableOption "the Antre gateway as a per-user service";

    configDir = mkOption {
      type = types.str;
      default = "${config.xdg.configHome}/antre";
      defaultText = lib.literalExpression ''"''${config.xdg.configHome}/antre"'';
      description = "Directory of `antre.toml`.";
    };

    dataDir = mkOption {
      type = types.str;
      default = "${config.home.homeDirectory}/.antre";
      defaultText = lib.literalExpression ''"''${config.home.homeDirectory}/.antre"'';
      description = "Databases, sessions, memory and logs.";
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
        ];

        home.packages = [ cfg.package ];

        # A plain `antre` in a shell then uses the service's directories.
        home.sessionVariables = {
          ANTRE_CONFIG_DIR = configDir;
          ANTRE_DATA_DIR = dataDir;
        };
      }

      (mkIf (!isDarwin) {
        systemd.user.services.antre = {
          Unit = {
            Description = "Antre gateway";
          };
          Service = {
            ExecStart = "${launcher}";
            Restart = "on-failure";
            RestartSec = 5;
          };
          Install.WantedBy = [ "default.target" ];
        };
      })

      (mkIf isDarwin {
        launchd.agents.antre = {
          enable = true;
          config = {
            Label = "ai.antre.gateway";
            ProgramArguments = [ "${launcher}" ];
            RunAtLoad = true;
            KeepAlive = true;
            ThrottleInterval = 5;
            ProcessType = "Interactive";
            StandardOutPath = "${dataDir}/logs/launchd.log";
            StandardErrorPath = "${dataDir}/logs/launchd.log";
          };
        };

        # launchd opens the log file before the launcher runs.
        home.activation.antreLogDir = lib.hm.dag.entryBefore [ "setupLaunchAgents" ] ''
          run mkdir -p ${lib.escapeShellArg "${dataDir}/logs"}
        '';
      })
    ]
  );
}
