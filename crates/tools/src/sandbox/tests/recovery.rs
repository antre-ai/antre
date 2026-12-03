#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::{
    Arc, Mutex,
    atomic::{AtomicUsize, Ordering},
};

use {super::*, crate::sandbox::recovery::*};

const CRUN_GONE: &str = "Error: OCI runtime error: crun: the container \
     `5099d1071de1eebcdc7e95436bbed1c71b24f060cccbd1e9016a43f70de8eb52` is not running";

fn ok(stdout: &str) -> ExecResult {
    ExecResult {
        stdout: stdout.into(),
        stderr: String::new(),
        exit_code: 0,
    }
}

fn gone() -> ExecResult {
    ExecResult {
        stdout: String::new(),
        stderr: CRUN_GONE.into(),
        exit_code: 255,
    }
}

/// Replays exec results in order and counts the default recovery steps.
struct ScriptedSandbox {
    responses: Mutex<Vec<ExecResult>>,
    exec_calls: AtomicUsize,
    cleanup_calls: AtomicUsize,
    ensure_ready_images: Mutex<Vec<Option<String>>>,
}

impl ScriptedSandbox {
    fn new(responses: Vec<ExecResult>) -> Arc<Self> {
        Arc::new(Self {
            responses: Mutex::new(responses),
            exec_calls: AtomicUsize::new(0),
            cleanup_calls: AtomicUsize::new(0),
            ensure_ready_images: Mutex::new(Vec::new()),
        })
    }

    fn restarts(&self) -> usize {
        self.cleanup_calls.load(Ordering::SeqCst)
    }
}

#[async_trait::async_trait]
impl Sandbox for ScriptedSandbox {
    fn backend_name(&self) -> &'static str {
        "podman"
    }

    async fn ensure_ready(&self, _id: &SandboxId, image_override: Option<&str>) -> Result<()> {
        self.ensure_ready_images
            .lock()
            .unwrap()
            .push(image_override.map(ToOwned::to_owned));
        Ok(())
    }

    async fn exec(&self, _id: &SandboxId, _command: &str, _opts: &ExecOpts) -> Result<ExecResult> {
        self.exec_calls.fetch_add(1, Ordering::SeqCst);
        let mut responses = self.responses.lock().unwrap();
        Ok(if responses.is_empty() {
            ok("")
        } else {
            responses.remove(0)
        })
    }

    async fn cleanup(&self, _id: &SandboxId) -> Result<()> {
        self.cleanup_calls.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

fn session_id() -> SandboxId {
    SandboxId {
        scope: SandboxScope::Session,
        key: "recovery".into(),
    }
}

#[test]
fn runtime_wordings_for_a_gone_container_are_recognised() {
    for text in [
        CRUN_GONE,
        "Error response from daemon: container 3f2a is not running",
        "Error response from daemon: No such container: antre-sandbox-main",
        "Error: no such container antre-sandbox-main",
        "Error: container 5099 is not running: container state improper",
        "OCI runtime exec failed: exec failed: cannot exec in a stopped container: container not running (OCI runtime)",
        "Error: internalError: \"failed to create process in container\" (cause: \"invalidState: \\\"cannot exec: container is not running\\\"\")",
        "Error: invalidState: \"container codex-stop-12016 is not running\"",
        "Error: internalError: \"failed to create process in container\" (cause: \"invalidState: \\\"no sandbox client exists: container is stopped\\\"\")",
        "Error: notFound: \"get failed: container antre-sandbox-main not found\"",
        "container not found: antre-sandbox-session-abc",
    ] {
        assert!(is_container_gone_error(text), "{text}");
    }
}

#[test]
fn ordinary_command_failures_are_not_mistaken_for_a_gone_container() {
    for text in [
        "permission denied: operation not permitted",
        "grep: /home/sandbox/missing: No such file or directory",
        "sh: 1: cargo: not found",
        "",
    ] {
        assert!(!is_container_gone_error(text), "{text}");
    }
}

#[tokio::test]
async fn exec_restarts_a_gone_container_and_runs_the_command_again() {
    let sandbox = ScriptedSandbox::new(vec![gone(), ok("alive")]);
    let result = exec_with_recovery(
        &*sandbox,
        &session_id(),
        Some("img:1"),
        "echo alive",
        &ExecOpts::default(),
    )
    .await
    .unwrap();

    assert_eq!(result.stdout, "alive");
    assert_eq!(sandbox.restarts(), 1);
    assert_eq!(sandbox.exec_calls.load(Ordering::SeqCst), 2);
    assert_eq!(*sandbox.ensure_ready_images.lock().unwrap(), vec![Some(
        "img:1".to_string()
    )]);
}

#[tokio::test]
async fn exec_reports_a_container_that_stays_gone_after_one_restart() {
    let sandbox = ScriptedSandbox::new(vec![gone(), gone(), ok("never")]);
    let error = exec_with_recovery(&*sandbox, &session_id(), None, "true", &ExecOpts::default())
        .await
        .unwrap_err()
        .to_string();

    assert!(
        error.contains("container had stopped; it was restarted"),
        "{error}"
    );
    assert!(error.contains("is not running"), "{error}");
    assert_eq!(sandbox.restarts(), 1);
    assert_eq!(sandbox.exec_calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn exec_leaves_ordinary_failures_alone() {
    let failed = ExecResult {
        stdout: String::new(),
        stderr: "sh: 1: cargo: not found".into(),
        exit_code: 127,
    };
    let sandbox = ScriptedSandbox::new(vec![failed]);
    let result = exec_with_recovery(
        &*sandbox,
        &session_id(),
        None,
        "cargo build",
        &ExecOpts::default(),
    )
    .await
    .unwrap();

    assert_eq!(result.exit_code, 127);
    assert_eq!(sandbox.restarts(), 0);
}

#[tokio::test]
async fn a_call_failing_with_a_gone_container_is_retried_once() {
    let sandbox = ScriptedSandbox::new(Vec::new());
    let counter = AtomicUsize::new(0);
    let attempts = &counter;
    let value = with_container_recovery(&*sandbox, &session_id(), None, || async move {
        if attempts.fetch_add(1, Ordering::SeqCst) == 0 {
            Err(Error::message(format!("sandbox grep failed: {CRUN_GONE}")))
        } else {
            Ok(7)
        }
    })
    .await
    .unwrap();

    assert_eq!(value, 7);
    assert_eq!(attempts.load(Ordering::SeqCst), 2);
    assert_eq!(sandbox.restarts(), 1);
}

#[tokio::test]
async fn other_errors_are_not_retried() {
    let sandbox = ScriptedSandbox::new(Vec::new());
    let counter = AtomicUsize::new(0);
    let attempts = &counter;
    let error = with_container_recovery(&*sandbox, &session_id(), None, || async move {
        attempts.fetch_add(1, Ordering::SeqCst);
        Err::<(), _>(Error::message("sandbox write failed: disk full"))
    })
    .await
    .unwrap_err();

    assert_eq!(error.to_string(), "sandbox write failed: disk full");
    assert_eq!(attempts.load(Ordering::SeqCst), 1);
    assert_eq!(sandbox.restarts(), 0);
}

#[tokio::test]
async fn a_failed_restart_is_reported() {
    struct NoRestart;

    #[async_trait::async_trait]
    impl Sandbox for NoRestart {
        fn backend_name(&self) -> &'static str {
            "podman"
        }

        async fn ensure_ready(&self, _id: &SandboxId, _image: Option<&str>) -> Result<()> {
            Err(Error::message("podman run failed: image missing"))
        }

        async fn exec(&self, _: &SandboxId, _: &str, _: &ExecOpts) -> Result<ExecResult> {
            Ok(gone())
        }

        async fn cleanup(&self, _id: &SandboxId) -> Result<()> {
            Ok(())
        }
    }

    let error = exec_with_recovery(
        &NoRestart,
        &session_id(),
        None,
        "true",
        &ExecOpts::default(),
    )
    .await
    .unwrap_err();
    assert_eq!(error.to_string(), "podman run failed: image missing");
}

#[tokio::test]
async fn sandbox_grep_recovers_from_a_gone_container() {
    use crate::sandbox::file_system::{
        CommandSandboxFileSystem, SandboxFileSystem, SandboxGrepMode, SandboxGrepOptions,
    };

    let sandbox = ScriptedSandbox::new(vec![gone(), ok("/home/sandbox/re/a.py\n")]);
    let backend: Arc<dyn Sandbox> = Arc::clone(&sandbox) as _;
    let fs = CommandSandboxFileSystem::new(backend, session_id()).with_image("img:1");
    let result = fs
        .grep(SandboxGrepOptions {
            pattern: "NEXT".into(),
            path: "/home/sandbox/re".into(),
            mode: SandboxGrepMode::FilesWithMatches,
            case_insensitive: false,
            include_globs: Vec::new(),
            offset: 0,
            head_limit: None,
            match_cap: None,
        })
        .await
        .unwrap();

    assert_eq!(result["files"][0], "/home/sandbox/re/a.py");
    assert_eq!(sandbox.restarts(), 1);
    assert_eq!(*sandbox.ensure_ready_images.lock().unwrap(), vec![Some(
        "img:1".to_string()
    )]);
}

#[tokio::test]
async fn sandbox_read_recovers_from_a_gone_container() {
    use crate::sandbox::file_system::{
        CommandSandboxFileSystem, SandboxFileSystem, SandboxReadResult,
    };

    let sandbox = ScriptedSandbox::new(vec![gone(), ok("aGk=")]);
    let backend: Arc<dyn Sandbox> = Arc::clone(&sandbox) as _;
    let fs = CommandSandboxFileSystem::new(backend, session_id());
    let result = fs.read_file("/home/sandbox/a.txt", 1024).await.unwrap();

    assert!(matches!(result, SandboxReadResult::Ok(ref bytes) if bytes == b"hi"));
    assert_eq!(sandbox.restarts(), 1);
}
