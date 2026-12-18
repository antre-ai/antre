# Options and helpers shared by the NixOS, nix-darwin and Home Manager
# modules. Each module imports this file with its own `lib` and `pkgs`.
{
  self,
  lib,
  pkgs,
}:
let
  inherit (lib) mkOption types literalExpression;

  tomlFormat = pkgs.formats.toml { };

  system = pkgs.stdenv.hostPlatform.system;
in
rec {
  inherit tomlFormat;

  defaultPackage = self.packages.${system}.default;
  defaultCourierPackage = self.packages.${system}.courier;

  # Options every flavour of the gateway service accepts.
  gatewayOptions = {
    package = mkOption {
      type = types.package;
      default = defaultPackage;
      defaultText = literalExpression "antre.packages.\${pkgs.stdenv.hostPlatform.system}.default";
      description = "The Antre package to run.";
    };

    bind = mkOption {
      type = types.str;
      default = "127.0.0.1";
      example = "0.0.0.0";
      description = ''
        Address the gateway listens on. It serves the web UI, the API and the
        WebSocket from one listener.
      '';
    };

    port = mkOption {
      type = types.port;
      default = 13131;
      description = "Port the gateway listens on.";
    };

    settings = mkOption {
      inherit (tomlFormat) type;
      default = { };
      example = literalExpression ''
        {
          identity.name = "Antre";
          providers.anthropic.models = [ "claude-opus-5-5" ];
          providers.openai.accounts = [
            { id = "personal"; api_key = "''${OPENAI_API_KEY}"; }
            { id = "work"; api_key = "''${OPENAI_WORK_KEY}"; }
          ];
          providers.custom-local.base_url = "http://127.0.0.1:8080/v1";
          mcp.servers.searxng = {
            command = lib.getExe pkgs.mcp-searxng;
            env.SEARXNG_URL = "http://127.0.0.1:8888";
          };
        }
      '';
      description = ''
        Contents of `antre.toml`, see the configuration reference. Strings may
        hold `''${VAR}`, which Antre replaces with the variable from its
        environment when it loads the file: put secrets in
        `environmentFile` and reference them that way, never inline, since
        this attrset ends up in the world-readable Nix store.

        When non-empty, the file is copied into the config directory each
        time the service starts, replacing changes made from the web UI.
        When empty, the module leaves `antre.toml` alone and the web UI owns
        it.
      '';
    };

    environmentFile = mkOption {
      type = types.nullOr types.str;
      default = null;
      example = "/run/secrets/antre.env";
      description = ''
        File of `NAME=value` lines loaded into the service environment, for
        API keys and tokens referenced from `settings` as `''${NAME}`. Give an
        absolute path outside the Nix store (sops-nix, agenix, a file you
        create by hand).
      '';
    };

    environment = mkOption {
      type = types.attrsOf types.str;
      default = { };
      example = {
        ANTRE_EXTERNAL_URL = "https://antre.example.com";
      };
      description = "Extra environment variables for the gateway. Not for secrets.";
    };

    extraPackages = mkOption {
      type = types.listOf types.package;
      default = [ ];
      example = literalExpression "[ pkgs.git pkgs.gh ]";
      description = ''
        Packages put on the gateway's `PATH`: tools the agent, MCP servers or
        external agents run on the host.
      '';
    };

    extraArgs = mkOption {
      type = types.listOf types.str;
      default = [ ];
      example = [
        "--log-level"
        "debug"
      ];
      description = "Extra command-line arguments for `antre`.";
    };
  };

  configFile = settings: tomlFormat.generate "antre.toml" settings;

  # Shell lines that create the config and data directories and install the
  # rendered config file. `antre.toml` stays a writable copy because Antre
  # writes `defaults.toml` next to it and saves web UI changes into it.
  prepareDirs =
    {
      settings,
      configDir,
      dataDir,
    }:
    ''
      ${pkgs.coreutils}/bin/mkdir -p ${lib.escapeShellArg configDir} ${lib.escapeShellArg dataDir}
    ''
    + lib.optionalString (settings != { }) ''
      ${pkgs.coreutils}/bin/install -m 0600 ${configFile settings} ${lib.escapeShellArg "${configDir}/antre.toml"}
    '';

  gatewayArgs =
    cfg:
    [
      "--bind"
      cfg.bind
      "--port"
      (toString cfg.port)
      "--no-open-browser"
    ]
    ++ cfg.extraArgs;

  gatewayEnvironment =
    {
      cfg,
      configDir,
      dataDir,
    }:
    {
      ANTRE_CONFIG_DIR = configDir;
      ANTRE_DATA_DIR = dataDir;
    }
    // cfg.environment;

  # One script prepares the directories, loads the env file (launchd has no
  # EnvironmentFile) and execs the gateway: nix-darwin and Home Manager.
  launcher =
    {
      cfg,
      configDir,
      dataDir,
      environmentExtra ? { },
    }:
    let
      env = gatewayEnvironment { inherit cfg configDir dataDir; } // environmentExtra;
    in
    pkgs.writeShellScript "antre-gateway" ''
      set -eu
      umask 077
      ${lib.concatStringsSep "\n" (lib.mapAttrsToList (n: v: "export ${n}=${lib.escapeShellArg v}") env)}
      ${lib.optionalString (cfg.extraPackages != [ ]) ''
        export PATH=${lib.escapeShellArg (lib.makeBinPath cfg.extraPackages)}:"$PATH"
      ''}
      ${prepareDirs {
        inherit (cfg) settings;
        inherit configDir dataDir;
      }}
      ${lib.optionalString (cfg.environmentFile != null) ''
        set -a
        . ${lib.escapeShellArg cfg.environmentFile}
        set +a
      ''}
      exec ${lib.getExe cfg.package} ${lib.escapeShellArgs (gatewayArgs cfg)}
    '';
}
