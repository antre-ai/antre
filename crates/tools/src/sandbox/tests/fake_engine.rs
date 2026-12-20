//! Container engines made of a shell script: no test may touch the containers of
//! the machine it runs on.

use std::{os::unix::fs::PermissionsExt as _, path::PathBuf};

pub(super) const IMAGE: &str = "docker.io/library/ubuntu:25.10";

/// A CLI that keeps its containers in a file, one `id<TAB>name<TAB>state` per
/// line, and supports what Docker and Podman do: `rm` refuses a running
/// container without `-f`, `container prune` deletes every stopped one.
pub(super) struct FakeEngine {
    dir: tempfile::TempDir,
}

impl FakeEngine {
    pub(super) fn new(containers: &[(&str, &str, &str)]) -> Self {
        let engine = Self {
            dir: tempfile::tempdir().unwrap(),
        };
        let rows: String = containers
            .iter()
            .map(|(id, name, state)| format!("{id}\t{name}\t{state}\n"))
            .collect();
        std::fs::write(engine.path("listed"), &rows).unwrap();
        std::fs::write(engine.path("containers"), rows).unwrap();
        // `ps` prints spaces for the tabs of the format, as Podman 3 does.
        engine.install(&format!(
            r#"cd "$(dirname "$0")" || exit 2
echo "$*" >> calls
tab=$(printf '\t')
drop() {{ grep -v "$1" containers > kept; mv kept containers; }}
case "$1" in
  --version) echo 'fake 1.0' ;;
  ps)
    [ "$2 $3" = "-a --format" ] || exit 2
    awk -F "$tab" -v format="$4" '{{
      line = format
      gsub(/[{{][{{][.]ID[}}][}}]/, $1, line)
      gsub(/[{{][{{][.]Names[}}][}}]/, $2, line)
      gsub(/[{{][{{][.]State[}}][}}]/, $3, line)
      gsub(/[{{][{{][.]Image[}}][}}]/, "{IMAGE}", line)
      gsub(/[{{][{{][.]CreatedAt[}}][}}]/, "2026-12-01 10:00:00 +0100 CET", line)
      print line
    }}' listed | tr "$tab" ' ' ;;
  container)
    [ "$2" = prune ] || exit 2
    drop "${{tab}}[Ee]xited" ;;
  stop)
    sed "s/^\($2${{tab}}.*${{tab}}\).*/\1exited/" containers > kept; mv kept containers ;;
  rm)
    shift
    force=; code=0
    if [ "$1" = -f ]; then force=1; shift; fi
    for id in "$@"; do
      if [ -z "$force" ] && grep -q "^$id${{tab}}.*${{tab}}running" containers; then
        echo "cannot remove container $id: container is running" >&2
        code=1
        continue
      fi
      drop "^$id${{tab}}"
      echo "$id"
    done
    exit $code ;;
  *) exit 2 ;;
esac
"#
        ));
        engine
    }

    /// Apple's `container`, with these containers running. It removes none.
    pub(super) fn apple(names: &[&str]) -> Self {
        let engine = Self {
            dir: tempfile::tempdir().unwrap(),
        };
        let entries: Vec<serde_json::Value> = names
            .iter()
            .map(|name| {
                serde_json::json!({
                    "configuration": { "id": name, "image": { "reference": IMAGE } },
                    "status": { "state": "running" },
                })
            })
            .collect();
        std::fs::write(
            engine.path("listed"),
            serde_json::to_string(&entries).unwrap(),
        )
        .unwrap();
        engine.install(
            r#"cd "$(dirname "$0")" || exit 2
echo "$*" >> calls
case "$*" in
  --version) echo 'fake 1.0' ;;
  'list --all --format json') cat listed ;;
  *) echo 'not found' >&2; exit 1 ;;
esac
"#,
        );
        engine
    }

    /// A CLI whose daemon does not answer.
    pub(super) fn down() -> Self {
        let engine = Self {
            dir: tempfile::tempdir().unwrap(),
        };
        engine.install(
            "[ \"$1\" = --version ] && exit 0\necho 'Cannot connect to the daemon' >&2\nexit 1\n",
        );
        engine
    }

    fn install(&self, script: &str) {
        let cli = self.path("engine");
        std::fs::write(&cli, format!("#!/bin/sh\n{script}")).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    pub(super) fn cli(&self) -> String {
        self.path("engine").display().to_string()
    }

    /// Start a container after the engine has listed it as stopped.
    pub(super) fn start_after_listing(&self, id: &str) {
        let containers = std::fs::read_to_string(self.path("containers")).unwrap();
        let started: String = containers
            .lines()
            .map(|line| match line.rsplit_once('\t') {
                Some((row, _)) if row.starts_with(id) => format!("{row}\trunning\n"),
                _ => format!("{line}\n"),
            })
            .collect();
        std::fs::write(self.path("containers"), started).unwrap();
    }

    /// Name and state of the containers left.
    pub(super) fn containers(&self) -> Vec<(String, String)> {
        std::fs::read_to_string(self.path("containers"))
            .unwrap()
            .lines()
            .filter_map(|line| {
                let mut columns = line.split('\t').skip(1).map(String::from);
                Some((columns.next()?, columns.next()?))
            })
            .collect()
    }

    pub(super) fn remaining(&self) -> Vec<String> {
        self.containers()
            .into_iter()
            .map(|(name, _)| name)
            .collect()
    }

    pub(super) fn subcommands(&self) -> Vec<String> {
        std::fs::read_to_string(self.path("calls"))
            .unwrap()
            .lines()
            .filter_map(|call| call.split(' ').next().map(String::from))
            .collect()
    }
}
