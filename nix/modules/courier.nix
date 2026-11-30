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

  cfg = config.services.antre-courier;
  common = import ./common.nix { inherit self lib pkgs; };

  # Secret files are handed over as systemd credentials, readable by the
  # dynamic user whatever their owner on disk.
  credentials = lib.filterAttrs (_: path: path != null) {
    token-secret = cfg.tokenSecretFile;
    registration-keys = cfg.registrationKeysFile;
    revoked-daemons = cfg.revokedDaemonsFile;
    apns-key = cfg.apns.keyFile;
    fcm-service-account = cfg.fcm.serviceAccountFile;
  };
  credentialPath = name: "%d/${name}";

  optionalFlag =
    flag: value:
    lib.optionals (value != null) [
      flag
      (toString value)
    ];

  args = [
    "--bind"
    cfg.bind
    "--port"
    (toString cfg.port)
    "--token-secret-file"
    (credentialPath "token-secret")
  ]
  ++ lib.optionals (cfg.registrationKeysFile != null) [
    "--registration-keys-file"
    (credentialPath "registration-keys")
  ]
  ++ lib.optionals (cfg.revokedDaemonsFile != null) [
    "--revoked-daemons-file"
    (credentialPath "revoked-daemons")
  ]
  ++ lib.optional cfg.trustForwardedFor "--trust-forwarded-for"
  ++ optionalFlag "--registrations-per-hour-per-ip" cfg.rateLimits.registrationsPerHourPerIp
  ++ optionalFlag "--pushes-per-minute-per-daemon" cfg.rateLimits.pushesPerMinutePerDaemon
  ++ optionalFlag "--pushes-per-minute-per-ip" cfg.rateLimits.pushesPerMinutePerIp
  ++ lib.optionals (cfg.apns.keyFile != null) [
    "--apns-key-path"
    (credentialPath "apns-key")
    "--apns-key-id"
    cfg.apns.keyId
    "--apns-team-id"
    cfg.apns.teamId
    "--apns-topic"
    cfg.apns.topic
  ]
  ++ optionalFlag "--apns-alert-text" cfg.apns.alertText
  ++ lib.optionals (cfg.fcm.serviceAccountFile != null) [
    "--fcm-service-account-path"
    (credentialPath "fcm-service-account")
  ]
  ++ lib.optional (!cfg.unifiedPush.enable) "--disable-unified-push"
  ++ cfg.extraArgs;

  nullOrSecretPath = mkOption {
    type = types.nullOr types.str;
    default = null;
  };
in
{
  options.services.antre-courier = {
    enable = mkEnableOption "Antre Courier, the push relay (APNS, FCM, UnifiedPush) for Antre daemons";

    package = mkOption {
      type = types.package;
      default = common.defaultCourierPackage;
      defaultText = lib.literalExpression "antre.packages.\${pkgs.stdenv.hostPlatform.system}.courier";
      description = "The Antre Courier package to run.";
    };

    bind = mkOption {
      type = types.str;
      default = "127.0.0.1";
      description = "Address to listen on. Keep loopback behind a reverse proxy.";
    };

    port = mkOption {
      type = types.port;
      default = 8090;
      description = "Port to listen on.";
    };

    openFirewall = mkOption {
      type = types.bool;
      default = false;
      description = "Open `port` in the firewall.";
    };

    tokenSecretFile = mkOption {
      type = types.str;
      example = "/run/secrets/courier-token-secret";
      description = ''
        File holding the secret (32 bytes or more) daemon tokens are signed
        with, for example `head -c 48 /dev/urandom | base64`. Replacing it
        revokes every token. Keep it out of the Nix store.
      '';
    };

    registrationKeysFile = nullOrSecretPath // {
      description = ''
        One key per line; only daemons presenting one can register. Null
        leaves registration open.
      '';
    };

    revokedDaemonsFile = nullOrSecretPath // {
      description = "One revoked daemon id per line.";
    };

    trustForwardedFor = mkOption {
      type = types.bool;
      default = false;
      description = ''
        Take the client address from the last `X-Forwarded-For` entry, for
        rate limiting. Only behind a reverse proxy that sets it.
      '';
    };

    rateLimits = {
      registrationsPerHourPerIp = mkOption {
        type = types.nullOr types.ints.positive;
        default = null;
        description = "Registrations per hour per client address (Courier's default: 10).";
      };
      pushesPerMinutePerDaemon = mkOption {
        type = types.nullOr types.ints.positive;
        default = null;
        description = "Pushes per minute per daemon (Courier's default: 120).";
      };
      pushesPerMinutePerIp = mkOption {
        type = types.nullOr types.ints.positive;
        default = null;
        description = "Pushes per minute per client address (Courier's default: 600).";
      };
    };

    apns = {
      keyFile = nullOrSecretPath // {
        description = "`.p8` key from App Store Connect. Null disables APNS.";
      };
      keyId = mkOption {
        type = types.nullOr types.str;
        default = null;
        description = "Key ID of the `.p8` key.";
      };
      teamId = mkOption {
        type = types.nullOr types.str;
        default = null;
        description = "Apple developer Team ID.";
      };
      topic = mkOption {
        type = types.nullOr types.str;
        default = null;
        example = "ai.antre.mobile";
        description = "Bundle identifier of the iOS app.";
      };
      alertText = mkOption {
        type = types.nullOr types.str;
        default = null;
        description = "Placeholder iOS shows when the app cannot decrypt in time.";
      };
    };

    fcm.serviceAccountFile = nullOrSecretPath // {
      description = "Google service account JSON with FCM access. Null disables FCM.";
    };

    unifiedPush.enable = mkOption {
      type = types.bool;
      default = true;
      description = "Accept UnifiedPush targets.";
    };

    extraArgs = mkOption {
      type = types.listOf types.str;
      default = [ ];
      description = "Extra command-line arguments for `antre-courier`.";
    };
  };

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion =
          cfg.apns.keyFile == null
          || lib.all (v: v != null) [
            cfg.apns.keyId
            cfg.apns.teamId
            cfg.apns.topic
          ];
        message = "services.antre-courier.apns: keyId, teamId and topic are required with keyFile.";
      }
    ]
    ++ lib.mapAttrsToList (name: path: {
      assertion = !lib.hasPrefix builtins.storeDir path;
      message = "services.antre-courier: the ${name} file must not be in the Nix store.";
    }) credentials;

    networking.firewall.allowedTCPPorts = mkIf cfg.openFirewall [ cfg.port ];

    systemd.services.antre-courier = {
      description = "Antre Courier push relay";
      wantedBy = [ "multi-user.target" ];
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];

      serviceConfig = {
        ExecStart = lib.escapeShellArgs ([ (lib.getExe cfg.package) ] ++ args);
        DynamicUser = true;
        LoadCredential = lib.mapAttrsToList (name: path: "${name}:${path}") credentials;
        Restart = "on-failure";
        RestartSec = 5;

        NoNewPrivileges = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateTmp = true;
        PrivateDevices = true;
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectKernelLogs = true;
        ProtectControlGroups = true;
        ProtectClock = true;
        ProtectHostname = true;
        ProtectProc = "invisible";
        ProcSubset = "pid";
        RestrictAddressFamilies = [
          "AF_UNIX"
          "AF_INET"
          "AF_INET6"
        ];
        RestrictNamespaces = true;
        RestrictRealtime = true;
        RestrictSUIDSGID = true;
        LockPersonality = true;
        MemoryDenyWriteExecute = true;
        SystemCallArchitectures = "native";
        SystemCallFilter = [
          "@system-service"
          "~@privileged"
        ];
        CapabilityBoundingSet = lib.optionals (cfg.port < 1024) [ "CAP_NET_BIND_SERVICE" ];
        AmbientCapabilities = lib.optionals (cfg.port < 1024) [ "CAP_NET_BIND_SERVICE" ];
        UMask = "0077";
      };
    };
  };
}
