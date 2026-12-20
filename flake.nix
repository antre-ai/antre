{
  description = "Antre - Personal AI gateway inspired by OpenClaw";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    rust-overlay = {
      url = "github:oxalica/rust-overlay";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    crane.url = "github:ipetkov/crane";
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
      rust-overlay,
      crane,
    }:
    let
      nixosModule = import ./nix/modules/nixos.nix { inherit self; };
      courierModule = import ./nix/modules/courier.nix { inherit self; };
      darwinModule = import ./nix/modules/darwin.nix { inherit self; };
      homeManagerModule = import ./nix/modules/home-manager.nix { inherit self; };

      # rebrand:keep-start
      # Configurations written for Moltis keep evaluating, with a warning.
      withMoltisAlias =
        module:
        { lib, ... }:
        {
          imports = [
            module
            (lib.mkRenamedOptionModule [ "services" "moltis" ] [ "services" "antre" ])
          ];
        };
      # rebrand:keep-end
    in
    {
      nixosModules = {
        antre = nixosModule;
        default = nixosModule;
        courier = courierModule;
        moltis = withMoltisAlias nixosModule; # rebrand:keep
      };

      darwinModules = {
        antre = darwinModule;
        default = darwinModule;
        moltis = withMoltisAlias darwinModule; # rebrand:keep
      };

      homeManagerModules = {
        antre = homeManagerModule;
        default = homeManagerModule;
        moltis = withMoltisAlias homeManagerModule; # rebrand:keep
      };

      overlays.default = final: _prev: {
        antre = self.packages.${final.stdenv.hostPlatform.system}.default;
        antre-courier = self.packages.${final.stdenv.hostPlatform.system}.courier;
      };
    }
    // flake-utils.lib.eachDefaultSystem (
      system:
      let
        overlays = [ (import rust-overlay) ];
        pkgs = import nixpkgs {
          inherit system overlays;
        };
        toolchainConfig = builtins.fromTOML (builtins.readFile ./rust-toolchain.toml);
        nightly = pkgs.lib.removePrefix "nightly-" toolchainConfig.toolchain.channel;
        rustToolchain = pkgs.rust-bin.nightly.${nightly}.default.override {
          targets = [ "wasm32-wasip2" ];
        };

        rustPlatform = pkgs.makeRustPlatform {
          cargo = rustToolchain;
          rustc = rustToolchain;
        };

        # One fixed-output derivation for every crate in Cargo.lock, shared by
        # all packages below. Update `hash` whenever Cargo.lock changes
        # (docs/src/nix.md, "Updating the hashes").
        cargoDeps = rustPlatform.fetchCargoVendor {
          # Cargo.lock alone, so a source edit leaves the vendored crates and
          # the compiled dependencies below untouched.
          src = pkgs.lib.fileset.toSource {
            root = ./.;
            fileset = ./Cargo.lock;
          };
          name = "antre-cargo-deps";
          hash = "sha256-7F/HgmLLql41Al1FLZoqISiTd5AWyMu1WwcmmbKwKh8=";
        };

        # Self-hosted builds favour build time over the last few percent of
        # speed: the release profile's single codegen unit and LTO make a
        # 4-core server compile the largest crates on one core.
        fastRelease = {
          CARGO_PROFILE_RELEASE_CODEGEN_UNITS = "16";
          CARGO_PROFILE_RELEASE_LTO = "false";
        };

        craneLib = (crane.mkLib pkgs).overrideToolchain (_: rustToolchain);

        crateSource = import ./nix/crate-source.nix {
          inherit (pkgs) lib runCommand;
          inherit craneLib;
          root = ./.;
        };

        # crane reads a top-level config.toml with absolute paths;
        # fetchCargoVendor ships .cargo/config.toml with a @vendor@ placeholder.
        craneVendorDir = pkgs.runCommand "antre-cargo-vendor-dir" { } ''
          mkdir -p $out
          substitute ${cargoDeps}/.cargo/config.toml $out/config.toml \
            --subst-var-by vendor ${cargoDeps}
        '';

        # Every Rust package compiles its dependencies in a `-deps` derivation
        # that depends only on the manifests, then itself on top. Everything
        # but `package` goes to both: any difference in features, flags or env
        # makes cargo rebuild the dependencies.
        craneBuild =
          args:
          let
            common =
              fastRelease
              // {
                version = "0.1.0";
                strictDeps = true;
                doCheck = false;
                cargoVendorDir = craneVendorDir;
                inherit (crateSource) dummySrc;
                # The dependency-only build only needs `cargo build`, not a check pass too.
                cargoCheckCommand = ":";
              }
              // builtins.removeAttrs args [ "package" ];
            cargoArtifacts = craneLib.buildDepsOnly (builtins.removeAttrs common [ "src" ]);
            package = args.package or { };
          in
          craneLib.buildPackage (
            common
            // { inherit cargoArtifacts; }
            // package
            // {
              passthru = {
                inherit cargoDeps cargoArtifacts;
              }
              // (package.passthru or { });
            }
          );

        zvecPrebuilt =
          let
            prebuilts = {
              x86_64-linux = {
                target = "x86_64-unknown-linux-gnu";
                hash = "sha256-4BLQIbBR/3w0oMmZfoAUpF2I6o5Ijzmy8+yTS5lDiSU=";
              };
              aarch64-linux = {
                target = "aarch64-unknown-linux-gnu";
                hash = "sha256-xzLD0rc7kWz3jNizT6MmjCjOiqXRVjNaZKDEKLNeBEI=";
              };
              aarch64-darwin = {
                target = "aarch64-apple-darwin";
                hash = "sha256-xihSumf3Mm+SzD0UWlWRs+H7pAkP+cehFD2VacFr73I=";
              };
            };
            prebuilt = prebuilts.${system} or null;
          in
          if prebuilt == null then
            null
          else
            pkgs.stdenvNoCC.mkDerivation {
              pname = "zvec-prebuilt";
              version = "0.6.0";
              src = pkgs.fetchurl {
                inherit (prebuilt) hash;
                url = "https://github.com/zvec-ai/zvec-rust/releases/download/v0.6.0/zvec-prebuilt-${prebuilt.target}.tar.gz";
              };
              sourceRoot = ".";
              dontConfigure = true;
              dontBuild = true;
              nativeBuildInputs = pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.autoPatchelfHook ];
              buildInputs = [ pkgs.zlib ];
              installPhase = ''
                runHook preInstall
                install -Dm755 libzvec_c_api${pkgs.stdenv.hostPlatform.extensions.library} -t $out/lib
                runHook postInstall
              '';
            };

        antre-web-assets = pkgs.buildNpmPackage {
          src = pkgs.lib.fileset.toSource {
            root = ./.;
            fileset = pkgs.lib.fileset.unions [
              ./crates/web/ui
              ./crates/web/src/assets
              # Tailwind reads the classes of these pages, and the service worker hashes the last two.
              ./crates/web/src/templates
              ./crates/common/src/outside_page
              ./crates/common/templates
            ];
          };
          pname = "antre-web-assets";
          version = "0.1.0";
          npmRoot = "crates/web/ui";
          npmDeps = pkgs.fetchNpmDeps {
            src = ./crates/web/ui;
            hash = "sha256-OgJqLyOWTjWUGriu/O7Zvm4t77GKRAUApoyMev+Z2ww=";
          };
          buildPhase = ''
            runHook preBuild
            npm run build:all --prefix crates/web/ui
            runHook postBuild
          '';
          installPhase = ''
            runHook preInstall
            mkdir -p $out
            cp -r crates/web/src/assets/. $out/
            runHook postInstall
          '';
        };

        antre-wasm-tools = craneBuild {
          pname = "antre-wasm-tools";
          src = crateSource.mkSource {
            crates = [
              "crates/wasm-tools/calc"
              "crates/wasm-tools/web-fetch"
              "crates/wasm-tools/web-search"
            ];
            extra = [ "wit" ];
          };
          cargoExtraArgs = "--locked --target wasm32-wasip2 -p antre-wasm-calc -p antre-wasm-web-fetch -p antre-wasm-web-search";
          package.cargoToml = ./crates/wasm-tools/calc/Cargo.toml;
          package.installPhaseCommand = ''
            install -Dm644 target/wasm32-wasip2/release/*.wasm -t $out/lib
          '';
        };

        antreArgs = {
          pname = "antre";
          src = crateSource.mkSource {
            crates = [ "crates/cli" ];
            extra = [
              "wit"
              "docs/src"
              # docs/src/changelog.md links to it.
              "CHANGELOG.md"
            ];
          };
          # zvec-rust publishes no x86_64-darwin prebuilt; use portable there.
          cargoExtraArgs = "--locked -p antre --no-default-features --features ${
            pkgs.lib.concatStringsSep "," [
              (if zvecPrebuilt == null then "portable" else "full")
              "embedded-assets"
              "embedded-wasm"
            ]
          }";
          preBuild = ''
            # The crate expects prefixed symbols; nixpkgs' jemalloc is unprefixed.
            unset JEMALLOC_OVERRIDE
          '';
          nativeBuildInputs = with pkgs; [
            rustPlatform.bindgenHook
            cmake
            perl
            pkg-config
          ];
          buildInputs =
            with pkgs;
            [
              aws-lc
              openssl
              sqlite
              zlib
              zstd
            ]
            ++ pkgs.lib.optional (zvecPrebuilt != null) zvecPrebuilt;
          AWS_LC_SYS_USE_SYSTEM = "1";
          ZVEC_LIB_DIR = pkgs.lib.optionalString (zvecPrebuilt != null) "${zvecPrebuilt}/lib";
        };
      in
      {
        packages.default = craneBuild (
          antreArgs
          // {
            package = {
              # crane reads the description here; `src` is a derivation.
              cargoToml = ./crates/cli/Cargo.toml;
              preBuild = antreArgs.preBuild + ''
                cp -r ${antre-web-assets}/. crates/web/src/assets/
                mkdir -p target/wasm32-wasip2/release/
                ln -s ${antre-wasm-tools}/lib/* target/wasm32-wasip2/release/
              '';

              # rebrand:keep-start
              # Services and wrappers written for Moltis still run `moltis`.
              postInstall = ''
                cat > $out/bin/moltis <<EOF
                #!${pkgs.runtimeShell}
                echo "warning: the moltis command is deprecated, run antre instead" >&2
                exec "$out/bin/antre" "\$@"
                EOF
                chmod +x $out/bin/moltis
              '';
              # rebrand:keep-end

              # The zvec dylib's install name is @rpath-relative and the Darwin
              # linker wrapper adds no rpath, so the binary would not start.
              postFixup = pkgs.lib.optionalString (zvecPrebuilt != null && pkgs.stdenv.hostPlatform.isDarwin) ''
                install_name_tool -add_rpath ${zvecPrebuilt}/lib $out/bin/antre
              '';

              # Fixed-output inputs, built alone by CI to catch stale hashes.
              passthru.npmDeps = antre-web-assets.npmDeps;

              meta = with pkgs.lib; {
                description = "Personal AI gateway inspired by OpenClaw";
                homepage = "https://antre-ai.github.io/";
                license = licenses.mit;
                mainProgram = "antre";
              };
            };
          }
        );

        packages.antre = self.packages.${system}.default;

        packages.courier = craneBuild {
          pname = "antre-courier";
          src = crateSource.mkSource {
            crates = [ "apps/courier" ];
          };
          cargoExtraArgs = "--locked -p antre-courier";
          nativeBuildInputs = with pkgs; [
            cmake
            perl
            pkg-config
          ];
          buildInputs = with pkgs; [ aws-lc ];
          AWS_LC_SYS_USE_SYSTEM = "1";
          package.cargoToml = ./apps/courier/Cargo.toml;
          package.meta = with pkgs.lib; {
            description = "Push relay (APNS, FCM, UnifiedPush) for Antre daemons";
            license = licenses.mit;
            mainProgram = "antre-courier";
          };
        };

        apps.default = {
          type = "app";
          program = pkgs.lib.getExe self.packages.${system}.default;
          meta.description = "Run the Antre gateway";
        };
        apps.courier = {
          type = "app";
          program = pkgs.lib.getExe self.packages.${system}.courier;
          meta.description = "Run the Antre Courier push relay";
        };

        checks = pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          nixos-module = import ./nix/tests/nixos.nix { inherit self pkgs; };
        };
        # rebrand:keep-start
        packages.moltis =
          pkgs.lib.warn "the moltis package is deprecated, use antre (packages.default)"
            self.packages.${system}.default;
        # rebrand:keep-end

        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            rustPlatform.bindgenHook
            pkgs.rust-bin.nightly.${nightly}.default
            rust-analyzer
            cmake
            perl
            pkg-config
          ];
        };
      }
    );
}
