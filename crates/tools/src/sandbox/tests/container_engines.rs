//! Listing, stopping and deleting containers when several engines are
//! installed, against fake ones.

use super::{
    fake_engine::{FakeEngine, IMAGE},
    *,
};

const SANDBOX: &str = "antre-main-sandbox-session-1";
const BROWSER: &str = "antre-main-browser-3f2a";

fn prefixes() -> Vec<String> {
    vec!["antre-main-sandbox".into(), "antre-main-browser".into()]
}

/// The programs of the engines, owned here because `EngineCli` borrows them.
struct Machine(Vec<(String, ContainerBackend)>);

impl Machine {
    fn new(engines: &[(&FakeEngine, ContainerBackend)]) -> Self {
        Self(
            engines
                .iter()
                .map(|(engine, backend)| (engine.cli(), *backend))
                .collect(),
        )
    }

    fn engines(&self) -> Vec<EngineCli<'_>> {
        self.0
            .iter()
            .map(|(program, backend)| EngineCli {
                program,
                backend: *backend,
            })
            .collect()
    }

    async fn list(&self) -> Vec<(String, ContainerBackend, ContainerRunState)> {
        list_containers_on(&self.engines(), &prefixes())
            .await
            .into_iter()
            .map(|container| (container.name, container.backend, container.state))
            .collect()
    }

    async fn stop(&self, name: &str, backend: Option<ContainerBackend>) -> Result<()> {
        stop_container_on(&self.engines(), name, backend).await
    }

    async fn remove(&self, name: &str, backend: Option<ContainerBackend>) -> Result<()> {
        remove_container_on(&self.engines(), name, backend).await
    }
}

#[tokio::test]
async fn lists_the_containers_of_podman() {
    let podman = FakeEngine::new(&[
        ("a1", SANDBOX, "running"),
        ("a2", BROWSER, "exited"),
        ("b1", "postgres", "running"),
        ("b2", "antre-work-sandbox-session-1", "running"),
    ]);
    let machine = Machine::new(&[(&podman, ContainerBackend::Podman)]);

    let containers = list_containers_on(&machine.engines(), &prefixes()).await;

    let [sandbox, browser] = containers.as_slice() else {
        panic!("unexpected containers: {containers:?}");
    };
    assert_eq!(sandbox.name, SANDBOX);
    assert_eq!(sandbox.image, IMAGE);
    assert_eq!(sandbox.state, ContainerRunState::Running);
    assert_eq!(sandbox.backend, ContainerBackend::Podman);
    assert_eq!(
        sandbox.started.as_deref(),
        Some("2026-12-01 10:00:00 +0100 CET")
    );
    assert_eq!(browser.name, BROWSER);
    assert_eq!(browser.state, ContainerRunState::Exited);
}

#[tokio::test]
async fn understands_the_states_that_podman_3_prints() {
    let podman = FakeEngine::new(&[
        ("a1", "antre-main-sandbox-1", "Up 3 minutes ago"),
        ("a2", "antre-main-sandbox-2", "Exited (137) 2 hours ago"),
        ("a3", "antre-main-sandbox-3", "Created"),
    ]);

    let listed = Machine::new(&[(&podman, ContainerBackend::Podman)])
        .list()
        .await;

    let states: Vec<_> = listed.into_iter().map(|(_, _, state)| state).collect();
    assert_eq!(states, [
        ContainerRunState::Running,
        ContainerRunState::Exited,
        ContainerRunState::Stopped,
    ]);
}

#[tokio::test]
async fn an_engine_that_does_not_answer_hides_only_its_own() {
    let podman = FakeEngine::new(&[("a1", SANDBOX, "running")]);
    let docker = FakeEngine::down();
    let machine = Machine::new(&[
        (&docker, ContainerBackend::Docker),
        (&podman, ContainerBackend::Podman),
    ]);

    assert_eq!(machine.list().await, [(
        SANDBOX.to_string(),
        ContainerBackend::Podman,
        ContainerRunState::Running
    )]);
}

#[tokio::test]
async fn podman_installed_as_docker_is_listed_once() {
    let podman = FakeEngine::new(&[("a1", SANDBOX, "running")]);
    let machine = Machine::new(&[
        (&podman, ContainerBackend::Docker),
        (&podman, ContainerBackend::Podman),
    ]);

    assert_eq!(machine.list().await.len(), 1);
    machine.remove(SANDBOX, None).await.unwrap();
    assert!(podman.remaining().is_empty());
}

#[tokio::test]
async fn a_podman_container_is_not_asked_to_docker() {
    let docker = FakeEngine::new(&[("b1", "postgres", "running")]);
    let podman = FakeEngine::new(&[("a1", SANDBOX, "running"), ("b1", "registry", "running")]);
    let machine = Machine::new(&[
        (&docker, ContainerBackend::Docker),
        (&podman, ContainerBackend::Podman),
    ]);

    machine.stop(SANDBOX, None).await.unwrap();
    assert_eq!(podman.containers(), [
        (SANDBOX.to_string(), "exited".to_string()),
        ("registry".to_string(), "running".to_string()),
    ]);

    machine.remove(SANDBOX, None).await.unwrap();
    assert_eq!(podman.remaining(), ["registry"]);
    assert_eq!(docker.remaining(), ["postgres"]);
    assert!(
        docker
            .subcommands()
            .iter()
            .all(|call| ["--version", "ps"].contains(&call.as_str()))
    );
}

/// A session that changed engine leaves a container of the same name behind.
#[tokio::test]
async fn the_same_name_on_two_engines_is_two_containers() {
    let docker = FakeEngine::new(&[("a1", SANDBOX, "running")]);
    let podman = FakeEngine::new(&[("a2", SANDBOX, "running")]);
    let machine = Machine::new(&[
        (&docker, ContainerBackend::Docker),
        (&podman, ContainerBackend::Podman),
    ]);
    assert_eq!(machine.list().await.len(), 2);

    machine
        .stop(SANDBOX, Some(ContainerBackend::Docker))
        .await
        .unwrap();
    machine
        .remove(SANDBOX, Some(ContainerBackend::Docker))
        .await
        .unwrap();

    assert!(docker.remaining().is_empty());
    assert_eq!(podman.containers(), [(
        SANDBOX.to_string(),
        "running".to_string()
    )]);
}

/// Asking Apple Container first used to hide the Docker container from the
/// list, without deleting it.
#[tokio::test]
async fn a_docker_container_is_deleted_when_apple_container_is_installed() {
    let apple = FakeEngine::apple(&["antre-main-sandbox-apple"]);
    let docker = FakeEngine::new(&[("a1", "antre-main-sandbox-docker", "running")]);
    let machine = Machine::new(&[
        (&apple, ContainerBackend::AppleContainer),
        (&docker, ContainerBackend::Docker),
    ]);
    assert_eq!(machine.list().await.len(), 2);

    machine
        .remove("antre-main-sandbox-docker", None)
        .await
        .unwrap();

    assert!(docker.remaining().is_empty());
    assert_eq!(apple.subcommands(), [
        "--version",
        "list",
        "--version",
        "list"
    ]);
    assert!(!is_zombie("antre-main-sandbox-docker"));
}

#[tokio::test]
async fn cleans_every_engine_and_keeps_the_other_containers() {
    let docker = FakeEngine::new(&[
        ("a1", SANDBOX, "exited"),
        ("b1", "antre-work-browser-9c1d", "running"),
    ]);
    let podman = FakeEngine::new(&[("a2", BROWSER, "running"), ("b1", "registry", "exited")]);
    let machine = Machine::new(&[
        (&docker, ContainerBackend::Docker),
        (&podman, ContainerBackend::Podman),
    ]);

    let mut removed = 0;
    for prefix in prefixes() {
        removed += clean_containers_on(&machine.engines(), &prefix).await;
    }

    assert_eq!(removed, 2);
    assert_eq!(docker.remaining(), ["antre-work-browser-9c1d"]);
    assert_eq!(podman.remaining(), ["registry"]);
    let calls = podman.subcommands();
    let stop = calls.iter().position(|call| call == "stop").unwrap();
    let remove = calls.iter().position(|call| call == "rm").unwrap();
    assert!(stop < remove);
}

#[tokio::test]
async fn a_container_that_is_gone_can_be_deleted_but_not_stopped() {
    let podman = FakeEngine::new(&[]);
    let machine = Machine::new(&[(&podman, ContainerBackend::Podman)]);

    machine.remove(SANDBOX, None).await.unwrap();
    let error = machine.stop(SANDBOX, None).await.unwrap_err();
    assert!(error.to_string().contains("no container named"));
}

#[tokio::test]
async fn reports_an_engine_that_may_still_have_the_container() {
    let podman = FakeEngine::new(&[]);
    let docker = FakeEngine::down();
    let machine = Machine::new(&[
        (&docker, ContainerBackend::Docker),
        (&podman, ContainerBackend::Podman),
    ]);

    let error = machine.remove(SANDBOX, None).await.unwrap_err();
    assert!(error.to_string().contains("Cannot connect to the daemon"));
    machine
        .remove(SANDBOX, Some(ContainerBackend::Podman))
        .await
        .unwrap();

    let error = Machine::new(&[]).stop(SANDBOX, None).await.unwrap_err();
    assert!(error.to_string().contains("no container CLI available"));
}

#[tokio::test]
async fn a_shell_opens_on_the_engine_that_runs_the_container() {
    let apple = FakeEngine::apple(&["antre-main-sandbox-apple"]);
    let docker = FakeEngine::new(&[("a1", SANDBOX, "exited"), ("a2", BROWSER, "running")]);
    let podman = FakeEngine::new(&[("b1", SANDBOX, "running"), ("b2", BROWSER, "running")]);
    let machine = Machine::new(&[
        (&apple, ContainerBackend::AppleContainer),
        (&docker, ContainerBackend::Docker),
        (&podman, ContainerBackend::Podman),
    ]);
    let engines = machine.engines();
    let cli = async |name: &str, backend| {
        running_container_cli_on(&engines, name, backend)
            .await
            .map(String::from)
            .map_err(|error| error.to_string())
    };
    let none = |name: &str| Err(format!("no running container named {name}"));

    assert_eq!(cli("antre-main-sandbox-apple", None).await, Ok(apple.cli()));
    assert_eq!(cli(SANDBOX, None).await, Ok(podman.cli()));
    assert_eq!(
        cli(BROWSER, Some(ContainerBackend::Podman)).await,
        Ok(podman.cli())
    );
    assert_eq!(
        cli(SANDBOX, Some(ContainerBackend::Docker)).await,
        none(SANDBOX)
    );
    assert_eq!(cli("--privileged", None).await, none("--privileged"));
}
