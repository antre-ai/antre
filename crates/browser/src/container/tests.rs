use super::*;

#[test]
fn test_find_available_port() {
    let port = find_available_port().unwrap();
    assert!(port > 0);
}

#[test]
fn test_new_browser_container_name_prefix() {
    let name = new_browser_container_name("antre-test-browser");
    assert!(name.starts_with("antre-test-browser-"));
}

#[test]
fn test_is_docker_available() {
    let _ = is_docker_available();
}

#[test]
fn test_is_container_available() {
    let _ = is_container_available();
}

#[test]
fn test_docker_backend_cli() {
    assert_eq!(ContainerBackend::Docker.cli(), "docker");
}

#[cfg(target_os = "macos")]
#[test]
fn test_apple_container_backend_cli() {
    assert_eq!(ContainerBackend::AppleContainer.cli(), "container");
}

#[test]
fn test_detect_backend_returns_some() {
    let result = detect_backend();
    if is_container_available() {
        assert!(result.is_ok());
    } else {
        assert!(result.is_err());
    }
}

#[test]
fn test_build_container_launch_args_without_low_memory() {
    let args = build_container_launch_args(1920, 1080, 0, None, ContainerBackend::Docker);
    assert_eq!(args, vec!["--window-size=1920,1080"]);
}

#[test]
fn test_build_container_launch_args_with_profile_dir() {
    let args = build_container_launch_args(
        1920,
        1080,
        0,
        Some("/data/browser-profile"),
        ContainerBackend::Docker,
    );
    assert!(args.contains(&"--user-data-dir=/data/browser-profile".to_string()));
    assert!(args.contains(&"--window-size=1920,1080".to_string()));
}

#[test]
fn test_build_container_launch_args_without_profile_dir() {
    let args = build_container_launch_args(1920, 1080, 0, None, ContainerBackend::Docker);
    assert!(args.iter().all(|arg| !arg.starts_with("--user-data-dir")));
}

#[test]
fn browser_profile_mount_path_uses_configured_host_data_dir() {
    let guest_profile = antre_config::data_dir()
        .join("browser")
        .join("profile")
        .join("sandbox")
        .join("browser-abc");

    let mount_dir = profile_mount_dir_for_backend(
        ContainerBackend::Docker,
        &guest_profile,
        Some(Path::new("/host/antre-data")),
    );

    assert_eq!(
        mount_dir,
        PathBuf::from("/host/antre-data/browser/profile/sandbox/browser-abc")
    );
}

#[test]
fn browser_profile_mount_path_ignores_relative_host_data_dir() {
    let guest_profile = antre_config::data_dir()
        .join("browser")
        .join("profile")
        .join("sandbox")
        .join("browser-relative");

    let mount_dir = profile_mount_dir_for_backend(
        ContainerBackend::Docker,
        &guest_profile,
        Some(Path::new("relative-host-data")),
    );

    assert_eq!(mount_dir, guest_profile);
}

#[test]
fn browser_profile_mount_path_keeps_custom_paths_outside_data_dir() {
    let mount_dir = profile_mount_dir_for_backend(
        ContainerBackend::Docker,
        Path::new("/custom/browser/profile"),
        Some(Path::new("/host/antre-data")),
    );

    assert_eq!(mount_dir, PathBuf::from("/custom/browser/profile"));
}

#[test]
fn browser_profile_precreate_uses_guest_path_when_mount_is_translated() {
    let guest_dir = Path::new("/home/antre/.antre/browser/profile/sandbox/browser-abc");
    let mount_dir = Path::new("/host/antre-data/browser/profile/sandbox/browser-abc");

    assert_eq!(
        profile_precreate_dir(Some(guest_dir), Some(mount_dir)),
        Some(guest_dir)
    );
}

#[test]
fn browser_profile_precreate_skips_untranslated_mount() {
    let guest_dir = Path::new("/custom/browser/profile");

    assert_eq!(
        profile_precreate_dir(Some(guest_dir), Some(guest_dir)),
        None
    );
}

#[cfg(unix)]
#[test]
fn remove_stale_profile_singletons_removes_dangling_symlinks() {
    use std::os::unix::fs::symlink;

    let temp_dir = tempfile::tempdir().unwrap();
    let profile_dir = temp_dir.path().join("profile");
    std::fs::create_dir_all(&profile_dir).unwrap();
    for name in ["SingletonLock", "SingletonCookie", "SingletonSocket"] {
        symlink("missing-target", profile_dir.join(name)).unwrap();
    }

    remove_stale_profile_singletons(&profile_dir);

    for name in ["SingletonLock", "SingletonCookie", "SingletonSocket"] {
        assert!(std::fs::symlink_metadata(profile_dir.join(name)).is_err());
    }
}

#[test]
#[serial_test::serial(browser_profile_lock)]
fn browser_profile_lock_prevents_live_singleton_cleanup() {
    let temp_dir = tempfile::tempdir().unwrap();
    let first_lock = prepare_browserless_v2_profile(temp_dir.path()).unwrap();
    let singleton = temp_dir.path().join("SingletonLock");
    std::fs::write(&singleton, "live-browser").unwrap();

    let error = prepare_browserless_v2_profile(temp_dir.path()).unwrap_err();
    assert!(error.to_string().contains("already in use"));
    assert!(singleton.is_file());

    drop(first_lock);
    drop(prepare_browserless_v2_profile(temp_dir.path()).unwrap());
    assert!(!singleton.exists());
}

#[test]
fn container_cleanup_is_confirmed_when_stop_or_remove_succeeds() {
    assert!(!cleanup_was_confirmed(false, false));
    assert!(cleanup_was_confirmed(true, false));
    assert!(cleanup_was_confirmed(false, true));
    assert!(cleanup_was_confirmed(true, true));
}

/// A CLI that has no container to stop nor to remove, and answers a listing
/// with `listing`.
#[cfg(unix)]
fn cli_without_container(dir: &Path, listing: &str) -> String {
    use std::os::unix::fs::PermissionsExt as _;

    let cli = dir.join("engine");
    let script = format!(
        "#!/bin/sh\ncase \"$1\" in ps|list) {listing} ;; *) echo 'no such container' >&2; exit 1 ;; esac\n"
    );
    std::fs::write(&cli, script).unwrap();
    std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
    cli.display().to_string()
}

/// Otherwise the profile would stay locked until Antre restarts.
#[cfg(unix)]
#[test]
fn cleanup_is_confirmed_when_the_container_was_deleted_from_outside() {
    let dir = tempfile::tempdir().unwrap();
    let stop = |listing: &str| {
        let cli = cli_without_container(dir.path(), listing);
        cleanup::stop_container_with(&cli, ContainerBackend::Podman, "antre-main-browser-1")
    };

    assert!(stop("echo antre-main-browser-12"));
    assert!(stop(":"));
    assert!(!stop("echo antre-main-browser-1"));
    assert!(!stop("exit 1"));
}

#[cfg(target_os = "macos")]
#[test]
fn cleanup_is_confirmed_when_apple_container_has_no_such_container() {
    let dir = tempfile::tempdir().unwrap();
    let stop = |listing: &str| {
        let cli = cli_without_container(dir.path(), listing);
        cleanup::stop_container_with(
            &cli,
            ContainerBackend::AppleContainer,
            "antre-main-browser-1",
        )
    };

    assert!(stop("echo '[]'"));
    assert!(!stop(
        r#"echo '[{"configuration":{"id":"antre-main-browser-1"}}]'"#
    ));
    assert!(!stop("echo 'not JSON'"));
}

/// An engine that keeps the names of its containers in a file, as Docker and
/// Podman print them, and removes one only when forced to: those left by a
/// crash still run.
#[cfg(unix)]
struct FakeEngine {
    dir: tempfile::TempDir,
}

#[cfg(unix)]
impl FakeEngine {
    fn new(names: &[&str]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("names"), names.join("\n") + "\n").unwrap();
        let engine = Self { dir };
        engine.install(
            r#"cd "$(dirname "$0")" || exit 2
case "$1 $2" in
  '--version ') ;;
  'ps -a') cat names ;;
  'rm -f') grep -vx -- "$3" names > kept; mv kept names ;;
  'list --all') sed 's/.*/{"configuration":{"id":"&"}}/' names | paste -sd, - | sed 's/.*/[&]/' ;;
  'delete --force') grep -vx -- "$3" names > kept; mv kept names ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
"#,
        );
        engine
    }

    /// Installed, but its daemon or its virtual machine is off.
    fn down() -> Self {
        let engine = Self {
            dir: tempfile::tempdir().unwrap(),
        };
        engine.install("[ \"$1\" = --version ] && exit 0\necho 'cannot connect' >&2\nexit 1\n");
        engine
    }

    fn install(&self, script: &str) {
        use std::os::unix::fs::PermissionsExt as _;

        let cli = self.dir.path().join("engine");
        std::fs::write(&cli, format!("#!/bin/sh\n{script}")).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn cli(&self) -> String {
        self.dir.path().join("engine").display().to_string()
    }

    fn names(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.path().join("names"))
            .unwrap()
            .lines()
            .map(String::from)
            .collect()
    }
}

#[cfg(unix)]
const OF_OTHERS: [&str; 4] = [
    "antre-work-browser-1",
    "antre-browser-1",
    "antre-main-browsers-db",
    "postgres",
];

#[cfg(unix)]
#[test]
fn stale_browsers_are_removed_from_every_engine() {
    let names = [
        ["antre-main-browser-1", "antre-main-browser-canvas-1"].as_slice(),
        &OF_OTHERS,
    ]
    .concat();
    let docker = FakeEngine::new(&names);
    let podman = FakeEngine::new(&names);

    let removed = cleanup::remove_stale_containers_on(
        &[
            (&docker.cli(), ContainerBackend::Docker),
            (&podman.cli(), ContainerBackend::Podman),
        ],
        "antre-main-browser",
    );

    assert_eq!(removed, 4);
    assert_eq!(docker.names(), OF_OTHERS);
    assert_eq!(podman.names(), OF_OTHERS);
}

#[cfg(target_os = "macos")]
#[test]
fn stale_browsers_are_removed_from_apple_container() {
    let apple = FakeEngine::new(&[["antre-main-browser-1"].as_slice(), &OF_OTHERS].concat());

    let removed = cleanup::remove_stale_containers_on(
        &[(&apple.cli(), ContainerBackend::AppleContainer)],
        "antre-main-browser",
    );

    assert_eq!(removed, 1);
    assert_eq!(apple.names(), OF_OTHERS);
}

#[cfg(unix)]
#[test]
fn an_engine_that_does_not_answer_does_not_keep_the_stale_browsers_of_the_next() {
    let docker = FakeEngine::down();
    let podman = FakeEngine::new(&["antre-main-browser-1"]);

    let removed = cleanup::remove_stale_containers_on(
        &[
            ("/nonexistent/container-engine", ContainerBackend::Docker),
            (&docker.cli(), ContainerBackend::Docker),
            (&podman.cli(), ContainerBackend::Podman),
        ],
        "antre-main-browser",
    );

    assert_eq!(removed, 1);
    assert!(podman.names().is_empty());
}

/// The managers of the agent, of the canvas and of the API start one after the
/// other, under prefixes that include each other.
#[cfg(unix)]
#[test]
fn browsers_of_this_process_are_not_stale_until_they_stop() {
    let in_use = new_browser_container_name("antre-main-browser-canvas");
    let podman = FakeEngine::new(&["antre-main-browser-1", &in_use]);
    let cli = podman.cli();
    let clean = || {
        cleanup::remove_stale_containers_on(
            &[(&cli, ContainerBackend::Podman)],
            "antre-main-browser",
        )
    };

    assert_eq!(clean(), 1);
    assert_eq!(podman.names(), [in_use.as_str()]);

    // The engine refuses to stop it, and then no longer has it.
    assert!(!cleanup::stop_container_with(
        &cli,
        ContainerBackend::Podman,
        &in_use
    ));
    assert_eq!(clean(), 0);
    let gone = FakeEngine::new(&[]);
    assert!(cleanup::stop_container_with(
        &gone.cli(),
        ContainerBackend::Podman,
        &in_use
    ));
    assert_eq!(clean(), 1);
}

#[test]
#[serial_test::serial(browser_profile_lock)]
fn failed_cleanup_retains_browser_profile_lock() {
    let temp_dir = tempfile::tempdir().unwrap();
    let profile_lock = prepare_browserless_v2_profile(temp_dir.path()).unwrap();

    let retained_lock = profile_lock_to_quarantine(Some(profile_lock), false);
    let error = prepare_browserless_v2_profile(temp_dir.path()).unwrap_err();
    assert!(error.to_string().contains("already in use"));

    drop(retained_lock);
    drop(prepare_browserless_v2_profile(temp_dir.path()).unwrap());
}

#[test]
#[serial_test::serial(browser_profile_lock)]
fn confirmed_cleanup_releases_browser_profile_lock() {
    let temp_dir = tempfile::tempdir().unwrap();
    let profile_lock = prepare_browserless_v2_profile(temp_dir.path()).unwrap();

    assert!(profile_lock_to_quarantine(Some(profile_lock), true).is_none());
    drop(prepare_browserless_v2_profile(temp_dir.path()).unwrap());
}

#[test]
fn browser_profile_permission_hint_points_to_host_data_dir() {
    let logs = "Failed to create /data/browser-profile/SingletonLock: Permission denied (13)";
    let hint = browser_profile_permission_hint(
        Some(logs),
        Some(Path::new(
            "/home/antre/.antre/browser/profile/sandbox/browser-abc",
        )),
        None,
    )
    .unwrap();

    assert!(hint.contains("under `[tools.exec.sandbox]`"));
    assert!(hint.contains("/home/antre/.antre/browser/profile/sandbox/browser-abc"));
}

#[test]
fn browser_profile_permission_hint_skips_when_host_data_dir_is_configured() {
    let logs = "Failed to create /data/browser-profile/SingletonLock: Permission denied (13)";

    assert_eq!(
        browser_profile_permission_hint(
            Some(logs),
            Some(Path::new(
                "/home/antre/.antre/browser/profile/sandbox/browser-abc"
            )),
            Some(Path::new("/host/antre-data")),
        ),
        None
    );
}

#[cfg(target_os = "macos")]
#[test]
fn test_build_container_launch_args_apple_container_has_disable_shm() {
    let args = build_container_launch_args(1920, 1080, 0, None, ContainerBackend::AppleContainer);
    assert!(args.contains(&"--disable-dev-shm-usage".to_string()));
    assert!(args.contains(&"--window-size=1920,1080".to_string()));
}

#[test]
fn test_build_container_launch_args_docker_no_disable_shm() {
    let args = build_container_launch_args(1920, 1080, 0, None, ContainerBackend::Docker);
    assert!(!args.contains(&"--disable-dev-shm-usage".to_string()));
}
