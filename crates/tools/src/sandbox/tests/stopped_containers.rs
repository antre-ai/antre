//! Cleaning of stopped containers, against a fake Docker-compatible engine.

use std::{os::unix::fs::PermissionsExt as _, path::PathBuf};

use super::*;

const PREFIX: &str = "antre-main-sandbox";

/// A CLI that keeps its containers in a file, one `id<TAB>name<TAB>state` per
/// line, and supports what Docker does: `rm` refuses a running container
/// without `-f`, `container prune` deletes every stopped one.
struct FakeEngine {
    dir: tempfile::TempDir,
}

impl FakeEngine {
    fn new(containers: &[(&str, &str, &str)]) -> Self {
        let engine = Self {
            dir: tempfile::tempdir().unwrap(),
        };
        let rows: String = containers
            .iter()
            .map(|(id, name, state)| format!("{id}\t{name}\t{state}\n"))
            .collect();
        std::fs::write(engine.path("listed"), &rows).unwrap();
        std::fs::write(engine.path("containers"), rows).unwrap();
        engine.install(
            r#"cd "$(dirname "$0")" || exit 2
echo "$*" >> calls
tab=$(printf '\t')
drop() { grep -v "$1" containers > kept; mv kept containers; }
case "$1" in
  --version) echo 'fake 1.0' ;;
  ps)
    [ "$*" = "ps -a --format {{.ID}}${tab}{{.Names}}${tab}{{.State}}" ] || exit 2
    cat listed ;;
  container)
    [ "$2" = prune ] || exit 2
    drop "${tab}[Ee]xited" ;;
  rm)
    shift
    force=; code=0
    if [ "$1" = -f ]; then force=1; shift; fi
    for id in "$@"; do
      if [ -z "$force" ] && grep -q "^$id${tab}.*${tab}running" containers; then
        echo "cannot remove container $id: container is running" >&2
        code=1
        continue
      fi
      drop "^$id${tab}"
      echo "$id"
    done
    exit $code ;;
  *) exit 2 ;;
esac
"#,
        );
        engine
    }

    /// A CLI whose daemon does not answer.
    fn down() -> Self {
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

    fn cli(&self) -> String {
        self.path("engine").display().to_string()
    }

    /// Start a container after the engine has listed it as stopped.
    fn start_after_listing(&self, id: &str) {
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

    fn remaining(&self) -> Vec<String> {
        std::fs::read_to_string(self.path("containers"))
            .unwrap()
            .lines()
            .filter_map(|line| line.split('\t').nth(1).map(String::from))
            .collect()
    }

    fn subcommands(&self) -> Vec<String> {
        std::fs::read_to_string(self.path("calls"))
            .unwrap()
            .lines()
            .filter_map(|call| call.split(' ').next().map(String::from))
            .collect()
    }
}

async fn clean(engines: &[&FakeEngine]) -> Result<usize> {
    let clis: Vec<String> = engines.iter().map(|engine| engine.cli()).collect();
    let clis: Vec<&str> = clis.iter().map(String::as_str).collect();
    remove_stopped_containers(&clis, &[PREFIX.to_string(), "antre-browser".to_string()]).await
}

#[tokio::test]
async fn stopped_containers_of_other_programs_survive() {
    let engine = FakeEngine::new(&[
        ("a1", "antre-main-sandbox-session-1", "exited"),
        ("a2", "antre-main-sandbox-session-2", "created"),
        ("a3", "antre-browser-3f2a", "dead"),
        ("b1", "postgres", "exited"),
        ("b2", "my-antre-main-sandbox-db", "exited"),
        ("b3", "antre-main-sandboxes-db", "exited"),
        ("b4", "antre-work-sandbox-session-1", "exited"),
    ]);

    assert_eq!(clean(&[&engine]).await.unwrap(), 3);
    assert_eq!(engine.remaining(), [
        "postgres",
        "my-antre-main-sandbox-db",
        "antre-main-sandboxes-db",
        "antre-work-sandbox-session-1",
    ]);
}

#[tokio::test]
async fn containers_in_use_survive() {
    let engine = FakeEngine::new(&[
        ("a1", "antre-main-sandbox-running", "running"),
        ("a2", "antre-main-sandbox-paused", "paused"),
        ("a3", "antre-main-sandbox-restarting", "restarting"),
    ]);

    assert_eq!(clean(&[&engine]).await.unwrap(), 0);
    assert_eq!(engine.remaining().len(), 3);
    assert_eq!(engine.subcommands(), ["--version", "ps"]);
}

#[tokio::test]
async fn a_container_started_since_the_listing_survives() {
    let engine = FakeEngine::new(&[
        ("a1", "antre-main-sandbox-back", "exited"),
        ("a2", "antre-main-sandbox-gone", "exited"),
    ]);
    engine.start_after_listing("a1");

    assert_eq!(clean(&[&engine]).await.unwrap(), 1);
    assert_eq!(engine.remaining(), ["antre-main-sandbox-back"]);
}

#[tokio::test]
async fn understands_the_states_of_older_podman_versions() {
    let engine = FakeEngine::new(&[
        ("a1", "antre-main-sandbox-1", "Exited (137) 2 hours ago"),
        ("a2", "antre-main-sandbox-2", "Created"),
        ("a3", "antre-main-sandbox-3", "Up 3 minutes ago"),
        ("b1", "registry", "Exited (0) 2 hours ago"),
    ]);

    assert_eq!(clean(&[&engine]).await.unwrap(), 2);
    assert_eq!(engine.remaining(), ["antre-main-sandbox-3", "registry"]);
}

#[tokio::test]
async fn cleans_every_engine_that_answers() {
    let docker = FakeEngine::new(&[
        ("a1", "antre-main-sandbox-1", "exited"),
        ("b1", "postgres", "exited"),
    ]);
    let podman = FakeEngine::new(&[
        ("a1", "antre-main-sandbox-2", "exited"),
        ("b1", "registry", "exited"),
    ]);

    let removed = clean(&[&docker, &FakeEngine::down(), &podman]).await;

    assert_eq!(removed.unwrap(), 2);
    assert_eq!(docker.remaining(), ["postgres"]);
    assert_eq!(podman.remaining(), ["registry"]);
}

#[tokio::test]
async fn reports_an_engine_that_does_not_answer() {
    let error = clean(&[&FakeEngine::down()]).await.unwrap_err();
    assert!(error.to_string().contains("Cannot connect to the daemon"));

    let error = clean(&[]).await.unwrap_err();
    assert!(error.to_string().contains("no container CLI available"));
}

#[test]
fn only_images_built_by_antre_are_sandbox_images() {
    for tag in [
        "antre-sandbox:0a1b",
        "antre-main-sandbox:0a1b",
        "docker.io/library/antre-main-sandbox:0a1b",
    ] {
        assert!(is_sandbox_image_tag(tag), "{tag}");
    }
    for tag in [
        "openclaw-sandbox:bookworm-slim",
        "registry.example.com/ci-sandbox:latest",
        "registry.example.com/antre-main-sandbox:latest",
        "antre-sandbox",
        "ubuntu:25.10",
    ] {
        assert!(!is_sandbox_image_tag(tag), "{tag}");
    }
}

#[tokio::test]
async fn refuses_to_remove_the_image_of_another_program() {
    let error = remove_sandbox_image("openclaw-sandbox:bookworm-slim")
        .await
        .unwrap_err();
    assert!(error.to_string().contains("refusing to remove"));
}
