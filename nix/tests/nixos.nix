# NixOS VM test of services.antre and services.antre-courier. Linux only:
#   nix build .#checks.x86_64-linux.nixos-module
{ self, pkgs }:
pkgs.testers.runNixOSTest {
  name = "antre-nixos-module";

  nodes.machine =
    { pkgs, ... }:
    {
      imports = [
        self.nixosModules.antre
        self.nixosModules.courier
      ];

      virtualisation.memorySize = 2048;

      # Test fixtures only: real secrets never go through the Nix store.
      environment.etc."antre-test.env".text = ''
        ANTRE_TEST_IDENTITY=Nixtest
      '';
      environment.etc."courier-token-secret".text = "0123456789abcdef0123456789abcdef0123456789abcdef";

      services.antre = {
        enable = true;
        reverseProxy.enable = true;
        environmentFile = "/etc/antre-test.env";
        extraPackages = [ pkgs.git ];
        settings = {
          identity.name = "\${ANTRE_TEST_IDENTITY}";
          heartbeat.enabled = false;
        };
      };

      services.antre-courier = {
        enable = true;
        tokenSecretFile = "/etc/courier-token-secret";
      };
    };

  testScript = ''
    machine.wait_for_unit("antre.service")
    machine.wait_for_open_port(13131)
    machine.succeed("curl -fsS http://127.0.0.1:13131/health")

    # Rendered settings, copied into the writable config directory.
    machine.succeed("grep -F 'ANTRE_TEST_IDENTITY' /var/lib/antre/config/antre.toml")
    machine.succeed("stat -c '%U %a' /var/lib/antre/config/antre.toml | grep -Fx 'antre 600'")
    machine.succeed("test -d /var/lib/antre/data")

    machine.succeed("systemctl show antre -p Environment | grep -F ANTRE_BEHIND_PROXY=true")

    # bubblewrap works inside the hardened unit.
    machine.succeed("journalctl -u antre | grep -F 'sandbox backend: OS sandbox'")

    # The CLI wrapper runs as the service user against the same directories.
    machine.succeed("antre --version")

    machine.wait_for_unit("antre-courier.service")
    machine.wait_for_open_port(8090)
    machine.succeed("curl -fsS http://127.0.0.1:8090/health")
  '';
}
