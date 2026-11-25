{
  description = "Moltis - Personal AI gateway inspired by OpenClaw";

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
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        overlays = [ (import rust-overlay) ];
        pkgs = import nixpkgs {
          inherit system overlays;
        };
        toolchainConfig = builtins.fromTOML (builtins.readFile ./rust-toolchain.toml);
        nightly = pkgs.lib.removePrefix "nightly-" toolchainConfig.toolchain.channel;
        wasmCraneLib = (crane.mkLib pkgs).overrideToolchain (
          p:
          p.rust-bin.nightly.${nightly}.default.override {
            targets = [ "wasm32-wasip2" ];
          }
        );

        rustToolchain = pkgs.rust-bin.nightly.${nightly}.default;

        rustPlatform = pkgs.makeRustPlatform {
          cargo = rustToolchain;
          rustc = rustToolchain;
        };

        # Create a clean source that includes necessary files and the wit directory
        src = pkgs.lib.cleanSourceWith {
          src = ./.;
          filter =
            path: type: (pkgs.lib.cleanSourceFilter path type) || (builtins.match ".*/wit.*" path != null);
        };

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

        moltis-web-assets = pkgs.buildNpmPackage {
          pname = "moltis-web-assets";
          version = "0.1.0";
          src = pkgs.lib.fileset.toSource {
            root = ./crates/web;
            fileset = pkgs.lib.fileset.unions [
              ./crates/web/ui
              ./crates/web/src/assets
            ];
          };
          npmRoot = "ui";
          npmDeps = pkgs.importNpmLock {
            npmRoot = ./crates/web/ui;
          };
          npmConfigHook = pkgs.importNpmLock.npmConfigHook;
          npmFlags = [ "--ignore-scripts" ];
          nativeBuildInputs = [
            pkgs.tailwindcss_4
          ]
          ++ pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.autoPatchelfHook ];
          buildInputs = pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.stdenv.cc.cc.lib ];
          dontAutoPatchelf = true;
          buildPhase = ''
            runHook preBuild
            ${pkgs.lib.optionalString pkgs.stdenv.hostPlatform.isLinux ''
              autoPatchelf ui/node_modules
            ''}
            pushd ui
            npm run build
            "${pkgs.tailwindcss_4}/bin/tailwindcss" -i input.css -o ../src/assets/css/style.css
            cp ../src/assets/css/style.css ../src/assets/style.css
            npm run build:sw
            popd
            runHook postBuild
          '';
          installPhase = ''
            runHook preInstall
            mkdir -p "$out/css"
            cp -r src/assets/dist "$out/dist"
            cp src/assets/css/style.css "$out/css/style.css"
            cp src/assets/style.css "$out/style.css"
            cp src/assets/sw.js "$out/sw.js"
            runHook postInstall
          '';
        };

        moltis-wasm-tools = wasmCraneLib.buildPackage {
          inherit src;
          pname = "moltis-wasm-tools";
          doCheck = false;
          cargoExtraArgs = "--target wasm32-wasip2 -p moltis-wasm-calc -p moltis-wasm-web-fetch -p moltis-wasm-web-search ";
          nativeBuildInputs =
            with pkgs;
            [
              rustPlatform.bindgenHook
              cmake
              perl
              pkg-config
            ]
            ++ pkgs.lib.optionals pkgs.stdenv.hostPlatform.isDarwin [
              pkgs.libiconv
            ];
        };
      in
      {
        packages.web-assets = moltis-web-assets;

        packages.default = rustPlatform.buildRustPackage {
          pname = "moltis";
          version = "0.1.0";
          inherit src;
          doCheck = false;

          buildNoDefaultFeatures = true;
          # zvec-rust publishes no x86_64-darwin prebuilt; use portable there.
          buildFeatures = [
            (if zvecPrebuilt == null then "portable" else "full")
            "embedded-assets"
            "embedded-wasm"
          ];
          preBuild = ''
            # The crate expects prefixed symbols; nixpkgs' jemalloc is unprefixed.
            unset JEMALLOC_OVERRIDE
            mkdir -p target/wasm32-wasip2/release/
            ln -s ${moltis-wasm-tools}/lib/* target/wasm32-wasip2/release/
            mkdir -p crates/web/src/assets/css
            rm -rf crates/web/src/assets/dist
            cp -r ${moltis-web-assets}/dist crates/web/src/assets/dist
            cp ${moltis-web-assets}/css/style.css crates/web/src/assets/css/style.css
            cp ${moltis-web-assets}/style.css crates/web/src/assets/style.css
            cp ${moltis-web-assets}/sw.js crates/web/src/assets/sw.js
          '';
          cargoDeps = rustPlatform.importCargoLock {
            lockFile = ./Cargo.lock;
            allowBuiltinFetchGit = true;
          };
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
          cargoBuildFlags = [
            "--bin"
            "moltis"
          ];
          # The zvec dylib's install name is @rpath-relative and the Darwin
          # linker wrapper adds no rpath, so the binary would not start.
          postFixup = pkgs.lib.optionalString (zvecPrebuilt != null && pkgs.stdenv.hostPlatform.isDarwin) ''
            install_name_tool -add_rpath ${zvecPrebuilt}/lib $out/bin/moltis
          '';

          meta = with pkgs.lib; {
            description = "Personal AI gateway inspired by OpenClaw";
            homepage = "https://www.moltis.org/";
            license = licenses.mit;
            mainProgram = "moltis";
          };
        };

        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            rustPlatform.bindgenHook
            pkgs.rust-bin.nightly.${nightly}.default
            rust-analyzer
            cmake
            perl
            pkg-config
            nodejs
            tailwindcss_4
          ];
        };
      }
    );
}
