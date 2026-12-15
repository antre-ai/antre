# Per-package build sources. Each holds the workspace manifests with dummy
# targets (every member must parse, and crane compiles dependencies from
# exactly this), the real sources of the workspace crates the package depends
# on, and the extra paths it reads outside them. An edit anywhere else leaves
# the package's derivations, and their hashes, unchanged.
{
  lib,
  runCommand,
  craneLib,
  root,
}:
let
  inherit (lib) fileset;

  rootManifest = builtins.fromTOML (builtins.readFile (root + "/Cargo.toml"));
  workspaceDeps = rootManifest.workspace.dependencies or { };

  relative = path: lib.removePrefix "${toString root}/" (toString path);

  readManifest = dir: builtins.fromTOML (builtins.readFile (root + "/${dir}/Cargo.toml"));

  # Normal and build dependencies, target-specific ones included. Dev
  # dependencies only matter to tests, which these builds do not run.
  dependencyTables =
    manifest:
    let
      tables = section: [
        (section.dependencies or { })
        (section.build-dependencies or { })
      ];
    in
    tables manifest ++ lib.concatMap tables (lib.attrValues (manifest.target or { }));

  pathDependencies =
    dir:
    let
      pathOf =
        name: spec:
        if spec ? path then
          [ (relative (root + "/${dir}/${spec.path}")) ]
        else if (spec.workspace or false) && workspaceDeps ? ${name} && workspaceDeps.${name} ? path then
          [ (relative (root + "/${workspaceDeps.${name}.path}")) ]
        else
          [ ];
      fromTable =
        table:
        lib.concatLists (lib.mapAttrsToList (name: spec: if builtins.isAttrs spec then pathOf name spec else [ ]) table);
    in
    lib.concatMap fromTable (dependencyTables (readManifest dir));

  crateClosure =
    dirs:
    map (item: item.key) (
      builtins.genericClosure {
        startSet = map (key: { inherit key; }) dirs;
        operator = item: map (key: { inherit key; }) (pathDependencies item.key);
      }
    );

  manifests = fileset.toSource {
    inherit root;
    fileset = fileset.unions (
      [
        (root + "/Cargo.toml")
        (root + "/Cargo.lock")
        (root + "/.cargo/config.toml")
      ]
      # Path dependencies outside `members` (crates/network-filter) are loaded too.
      ++ map (dir: root + "/${dir}/Cargo.toml") (crateClosure rootManifest.workspace.members)
    );
  };
in
rec {
  dummySrc = craneLib.mkDummySrc { src = manifests; };

  # `crates`: workspace directories of the crates to build; their path
  # dependencies are added. `extra`: other paths they read at build time.
  mkSource =
    {
      crates,
      extra ? [ ],
    }:
    let
      real = fileset.toSource {
        inherit root;
        # The real root manifest: crates inherit `workspace.lints` and package
        # fields that crane's cleaned copy drops.
        fileset = fileset.unions (
          [ (root + "/Cargo.toml") ] ++ map (dir: root + "/${dir}") (crateClosure crates ++ extra)
        );
      };
    in
    # Named like crane's dummy source: the dependency artifacts hold absolute
    # /build/source paths (cargo fingerprints, CMake caches) that must match.
    runCommand "source" { } ''
      cp -r --no-preserve=mode ${dummySrc} $out
      cp -r --no-preserve=mode ${real}/. $out/
    '';
}
