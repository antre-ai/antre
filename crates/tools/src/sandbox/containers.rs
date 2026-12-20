//! Container image and container lifecycle management.

use std::collections::HashSet;

use {
    serde::{Deserialize, Serialize},
    sha2::{Digest, Sha256},
    tracing::{debug, info, warn},
};

#[cfg(any(target_os = "macos", test))]
use super::types::APPLE_CONTAINER_SAFE_WORKDIR;
#[cfg(target_os = "macos")]
use super::types::ResourceLimits;
use {
    super::{
        container_name::has_container_prefix,
        types::{
            GO_TOOL_INSTALLS, GOGCLI_MODULE_PATH, GOGCLI_VERSION, SANDBOX_HOME_DIR,
            canonical_sandbox_packages,
        },
    },
    crate::error::{Error, Result},
};

/// Packages superseded by NodeSource's `nodejs` (which bundles npm).
/// Only filtered when `nodejs` is in the package list.
const NODESOURCE_SUPERSEDED_PACKAGES: &[&str] = &["npm"];

/// Packages installed from third-party repos that must be excluded from the
/// main `apt-get install` (they are installed by their own repo setup block).
const THIRD_PARTY_REPO_PACKAGES: &[&str] = &["gh"];

pub(crate) fn sandbox_image_dockerfile(base: &str, packages: &[String]) -> String {
    let canonical = canonical_sandbox_packages(packages);
    let has_nodejs = canonical.iter().any(|p| p == "nodejs");
    let has_gh = canonical.iter().any(|p| p == "gh");
    let pkg_list: Vec<&str> = canonical
        .iter()
        .map(String::as_str)
        .filter(|p| !has_nodejs || !NODESOURCE_SUPERSEDED_PACKAGES.contains(p))
        .filter(|p| !THIRD_PARTY_REPO_PACKAGES.contains(p))
        .collect();
    let pkg_str = pkg_list.join(" ");

    // If nodejs is requested, bootstrap curl+gnupg, add the NodeSource 22.x
    // repo, then let the main apt-get install pick up nodejs v22 (bundles npm).
    let nodesource_setup = if has_nodejs {
        "RUN apt-get update -qq \
&& apt-get install -y -qq curl gnupg \
&& install -m 0755 -d /etc/apt/keyrings \
&& curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
   | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
&& echo \"deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main\" \
   > /etc/apt/sources.list.d/nodesource.list \
&& rm -rf /var/lib/apt/lists/*\n"
    } else {
        ""
    };

    // If gh (GitHub CLI) is requested, add the GitHub apt repository.
    let gh_setup = if has_gh {
        "RUN apt-get update -qq \
&& apt-get install -y -qq curl gnupg \
&& install -m 0755 -d /etc/apt/keyrings \
&& curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
   -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
&& chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
&& echo \"deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main\" \
   > /etc/apt/sources.list.d/github-cli.list \
&& apt-get update -qq && apt-get install -y -qq gh \
&& rm -rf /var/lib/apt/lists/*\n"
    } else {
        ""
    };

    // Build additional `go install` commands for bundled CLI tools.
    let extra_go_installs: String = GO_TOOL_INSTALLS
        .iter()
        .map(|(module, version, _bin)| {
            format!("        && GOBIN=/usr/local/bin go install {module}@{version} \\\n")
        })
        .collect();

    format!(
        "FROM {base}\n\
{nodesource_setup}\
{gh_setup}\
RUN apt-get update -qq && apt-get install -y -qq {pkg_str} \
    && mkdir -p {SANDBOX_HOME_DIR}\n\
RUN if command -v corepack >/dev/null 2>&1; then corepack enable; fi\n\
RUN if command -v go >/dev/null 2>&1; then \
        GOBIN=/usr/local/bin go install {GOGCLI_MODULE_PATH}@{GOGCLI_VERSION} \
        && ln -sf /usr/local/bin/gog /usr/local/bin/gogcli \\\n\
{extra_go_installs}\
        ; \
    fi\n\
RUN curl -fsSL https://mise.jdx.dev/install.sh | sh \
    && echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> /etc/profile.d/mise.sh\n\
ENV HOME={SANDBOX_HOME_DIR}\n\
ENV PATH={SANDBOX_HOME_DIR}/.local/bin:/root/.local/bin:$PATH\n\
WORKDIR {SANDBOX_HOME_DIR}\n"
    )
}

#[cfg(target_os = "macos")]
const APPLE_CONTAINER_FALLBACK_SLEEP_SECONDS: u64 = 2_147_483_647;

#[cfg(any(target_os = "macos", test))]
fn apple_container_wrap_shell_command(shell_command: String) -> String {
    format!("mkdir -p {SANDBOX_HOME_DIR} && {shell_command}")
}

#[cfg(target_os = "macos")]
pub(crate) fn apple_container_bootstrap_command() -> String {
    apple_container_wrap_shell_command(format!(
        "if command -v gnusleep >/dev/null 2>&1; then exec gnusleep infinity; else exec sleep {APPLE_CONTAINER_FALLBACK_SLEEP_SECONDS}; fi"
    ))
}

#[cfg(target_os = "macos")]
pub(crate) fn apple_container_run_args(
    name: &str,
    image: &str,
    tz: Option<&str>,
    volumes: &[String],
    resource_limits: &ResourceLimits,
) -> Result<Vec<String>> {
    validate_apple_container_resource_limits(resource_limits)?;

    let mut args = vec![
        "run".to_string(),
        "-d".to_string(),
        "--name".to_string(),
        name.to_string(),
        "--workdir".to_string(),
        APPLE_CONTAINER_SAFE_WORKDIR.to_string(),
    ];

    if let Some(tz) = tz {
        args.extend(["-e".to_string(), format!("TZ={tz}")]);
    }
    if let Some(ref memory) = resource_limits.memory_limit {
        args.extend(["--memory".to_string(), memory.clone()]);
    }
    if let Some(cpus) = resource_limits.cpu_quota {
        args.extend(["--cpus".to_string(), cpus.to_string()]);
    }
    if let Some(pids) = resource_limits.pids_max {
        args.extend(["--ulimit".to_string(), format!("nproc={pids}")]);
    }
    for volume in volumes {
        args.extend(["--volume".to_string(), volume.to_string()]);
    }

    args.push(image.to_string());
    args.extend([
        "sh".to_string(),
        "-c".to_string(),
        apple_container_bootstrap_command(),
    ]);
    Ok(args)
}

#[cfg(target_os = "macos")]
pub(crate) fn validate_apple_container_resource_limits(
    resource_limits: &ResourceLimits,
) -> Result<()> {
    let Some(cpus) = resource_limits.cpu_quota else {
        return Ok(());
    };
    let valid = cpus.is_finite()
        && cpus >= 1.0
        && cpus.fract() == 0.0
        && cpus.to_string().parse::<i64>().is_ok();
    if !valid {
        return Err(Error::message(format!(
            "Apple Container requires cpu_quota to be a positive whole number, got {cpus}"
        )));
    }
    Ok(())
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn apple_container_exec_args(name: &str, shell_command: String) -> Vec<String> {
    vec![
        "exec".to_string(),
        "--workdir".to_string(),
        APPLE_CONTAINER_SAFE_WORKDIR.to_string(),
        name.to_string(),
        "sh".to_string(),
        "-c".to_string(),
        apple_container_wrap_shell_command(shell_command),
    ]
}

pub(crate) fn container_exec_shell_args(
    cli: &str,
    container_name: &str,
    shell_command: String,
) -> Vec<String> {
    #[cfg(any(target_os = "macos", test))]
    if cli == "container" {
        return apple_container_exec_args(container_name, shell_command);
    }

    #[cfg(not(any(target_os = "macos", test)))]
    let _ = cli;

    vec![
        "exec".to_string(),
        container_name.to_string(),
        "sh".to_string(),
        "-c".to_string(),
        shell_command,
    ]
}

/// Compute the content-hash tag for a pre-built sandbox image.
/// Pure function — independent of any specific container CLI.
pub fn sandbox_image_tag(repo: &str, base: &str, packages: &[String]) -> String {
    let dockerfile = sandbox_image_dockerfile(base, packages);
    let digest = Sha256::digest(dockerfile.as_bytes());
    format!("{repo}:{}", hex::encode(digest))
}

/// Whether `tag` names an image built by Antre: `antre-sandbox:*` or
/// `antre-<instance>-sandbox:*`. Other programs also use a `-sandbox` suffix
/// (`openclaw-sandbox`).
pub(crate) fn is_sandbox_image_tag(tag: &str) -> bool {
    let Some((repo, _)) = tag.split_once(':') else {
        return false;
    };
    let repo = repo.strip_prefix("docker.io/library/").unwrap_or(repo);
    repo.starts_with("antre-") && repo.ends_with("-sandbox")
}

/// Return the deterministic image tag for the current sandbox config when the
/// requested image points to a local pre-built sandbox repository.
///
/// This allows recover-on-demand behavior when users delete local pre-built
/// images from the UI while Antre is still running.
pub(crate) fn rebuildable_sandbox_image_tag(
    requested_image: &str,
    image_repo: &str,
    base_image: &str,
    packages: &[String],
) -> Option<String> {
    if packages.is_empty() {
        return None;
    }
    if !requested_image.starts_with(&format!("{image_repo}:")) {
        return None;
    }
    Some(sandbox_image_tag(image_repo, base_image, packages))
}

/// OCI-compatible CLI binaries that use Docker-format commands
/// (`image ls`, `ps`, `system df`, etc.).
pub(crate) const OCI_COMPATIBLE_CLIS: &[&str] = &["docker", "podman"];

/// Check whether a container image exists locally.
/// `cli` is the container CLI binary (e.g. `"docker"`, `"podman"`, or `"container"`).
pub(crate) async fn sandbox_image_exists(cli: &str, tag: &str) -> bool {
    tokio::process::Command::new(cli)
        .args(["image", "inspect", tag])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .await
        .is_ok_and(|s| s.success())
}

/// Information about a locally cached sandbox image.
#[derive(Debug, Clone)]
pub struct SandboxImage {
    pub tag: String,
    pub size: String,
    pub created: String,
}

/// List all local `antre-<instance>-sandbox:*` images across available container CLIs.
pub async fn list_sandbox_images() -> Result<Vec<SandboxImage>> {
    list_images_matching(is_sandbox_image_tag).await
}

pub async fn list_antre_images(extra_repositories: &[String]) -> Result<Vec<SandboxImage>> {
    list_images_matching(|tag| {
        is_sandbox_image_tag(tag) || extra_repositories.iter().any(|repo| tag.starts_with(repo))
    })
    .await
}

async fn list_images_matching(matches_tag: impl Fn(&str) -> bool) -> Result<Vec<SandboxImage>> {
    let mut images = Vec::new();
    let mut seen = HashSet::new();

    // Docker/Podman: both support --format with Go templates.
    for cli in OCI_COMPATIBLE_CLIS {
        if !is_cli_available(cli) {
            continue;
        }
        let output = tokio::process::Command::new(cli)
            .args([
                "image",
                "ls",
                "--format",
                "{{.Repository}}:{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}",
            ])
            .output()
            .await?;
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines() {
                let parts: Vec<&str> = line.splitn(3, '\t').collect();
                if parts.len() != 3 {
                    continue;
                }
                // Podman prefixes local repos with "localhost/"; normalize.
                let tag = parts[0].strip_prefix("localhost/").unwrap_or(parts[0]);
                if matches_tag(tag) && seen.insert(tag.to_string()) {
                    images.push(SandboxImage {
                        tag: tag.to_string(),
                        size: parts[1].to_string(),
                        created: parts[2].to_string(),
                    });
                }
            }
        }
    }

    // Apple Container: fixed table output (NAME  TAG  DIGEST), no --format.
    // Parse the table, then use `image inspect` JSON for metadata.
    if is_cli_available("container") {
        let output = tokio::process::Command::new("container")
            .args(["image", "ls"])
            .output()
            .await?;
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines().skip(1) {
                // Columns are whitespace-separated: NAME TAG DIGEST
                let cols: Vec<&str> = line.split_whitespace().collect();
                if cols.len() >= 2 {
                    let tag = format!("{}:{}", cols[0], cols[1]);
                    if !matches_tag(&tag) {
                        continue;
                    }
                    if !seen.insert(tag.clone()) {
                        continue;
                    }
                    // Fetch size and created from inspect JSON.
                    let (size, created) = inspect_apple_container_image(&tag).await;
                    images.push(SandboxImage { tag, size, created });
                }
            }
        }
    }

    Ok(images)
}

/// Extract size and created timestamp from Apple Container `image inspect` JSON.
async fn inspect_apple_container_image(tag: &str) -> (String, String) {
    let output = tokio::process::Command::new("container")
        .args(["image", "inspect", tag])
        .output()
        .await;
    let fallback = ("—".to_string(), "—".to_string());
    let Ok(output) = output else {
        return fallback;
    };
    if !output.status.success() {
        return fallback;
    }
    let Ok(json): std::result::Result<serde_json::Value, _> =
        serde_json::from_slice(&output.stdout)
    else {
        return fallback;
    };
    let entry = json.as_array().and_then(|a| a.first());
    let Some(entry) = entry else {
        return fallback;
    };
    let created = entry
        .pointer("/index/annotations/org.opencontainers.image.created")
        .and_then(|v| v.as_str())
        .unwrap_or("—")
        .to_string();
    let size = entry
        .pointer("/variants/0/size")
        .and_then(|v| v.as_u64())
        .map(format_bytes)
        .unwrap_or_else(|| "—".to_string());
    (size, created)
}

/// Format a byte count as a human-readable string (e.g. "361 MB").
pub(crate) fn format_bytes(bytes: u64) -> String {
    const KB: u64 = 1024;
    const MB: u64 = 1024 * KB;
    const GB: u64 = 1024 * MB;
    if bytes >= GB {
        format!("{:.1} GB", bytes as f64 / GB as f64)
    } else if bytes >= MB {
        format!("{:.0} MB", bytes as f64 / MB as f64)
    } else if bytes >= KB {
        format!("{:.0} KB", bytes as f64 / KB as f64)
    } else {
        format!("{bytes} B")
    }
}

/// Remove a specific `antre-<instance>-sandbox:*` image.
pub async fn remove_sandbox_image(tag: &str) -> Result<()> {
    if !is_sandbox_image_tag(tag) {
        return Err(Error::message(format!(
            "refusing to remove non-sandbox image: {tag}"
        )));
    }
    // OCI-compatible CLIs (docker, podman) + Apple Container.
    let all_clis: Vec<&str> = OCI_COMPATIBLE_CLIS
        .iter()
        .copied()
        .chain(std::iter::once("container"))
        .collect();
    for cli in &all_clis {
        if !is_cli_available(cli) {
            continue;
        }
        if sandbox_image_exists(cli, tag).await {
            // Apple Container uses `image delete`, Docker/Podman use `image rm`.
            let subcmd = if *cli == "container" {
                "delete"
            } else {
                "rm"
            };
            let output = tokio::process::Command::new(cli)
                .args(["image", subcmd, tag])
                .output()
                .await?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(Error::message(format!(
                    "{cli} image {subcmd} failed for {tag}: {}",
                    stderr.trim()
                )));
            }
        }
    }
    Ok(())
}

/// Remove all local `antre-<instance>-sandbox:*` images.
pub async fn clean_sandbox_images() -> Result<usize> {
    let images = list_sandbox_images().await?;
    let count = images.len();
    for img in &images {
        remove_sandbox_image(&img.tag).await?;
    }
    Ok(count)
}

// ── Running container management ─────────────────────────────────────────────

/// State of a running/stopped container.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ContainerRunState {
    Running,
    Stopped,
    Exited,
    Unknown,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum AppleContainerState {
    Running,
    Stopped,
    Exited,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum AppleContainerStatus {
    Legacy(AppleContainerState),
    Current { state: AppleContainerState },
}

impl AppleContainerStatus {
    fn run_state(&self) -> ContainerRunState {
        match self {
            Self::Legacy(state) | Self::Current { state } => match state {
                AppleContainerState::Running => ContainerRunState::Running,
                AppleContainerState::Stopped => ContainerRunState::Stopped,
                AppleContainerState::Exited => ContainerRunState::Exited,
                AppleContainerState::Unknown => ContainerRunState::Unknown,
            },
        }
    }
}

fn apple_container_run_state(entry: &serde_json::Value) -> Option<ContainerRunState> {
    let status =
        serde_json::from_value::<AppleContainerStatus>(entry.get("status")?.clone()).ok()?;
    Some(status.run_state())
}

/// Which container backend manages this container.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ContainerBackend {
    AppleContainer,
    Docker,
    Podman,
}

/// A container managed by antre (running, stopped, or exited).
#[derive(Debug, Clone, Serialize)]
pub struct RunningContainer {
    /// Identifier on its engine: the name, for Apple Container.
    #[serde(skip)]
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: ContainerRunState,
    pub backend: ContainerBackend,
    pub cpus: Option<u32>,
    pub memory_mb: Option<u64>,
    pub started: Option<String>,
    pub addr: Option<String>,
}

/// Containers that failed removal but are no longer truly present in the
/// runtime. These ghosts appear in `container list` after a failed
/// `container rm -f` and cannot be deleted until the daemon restarts.
/// Filtering them out of list results gives the UI a consistent view.
static ZOMBIE_CONTAINERS: std::sync::LazyLock<std::sync::RwLock<HashSet<String>>> =
    std::sync::LazyLock::new(|| std::sync::RwLock::new(HashSet::new()));

pub(crate) fn mark_zombie(name: &str) {
    if let Ok(mut set) = ZOMBIE_CONTAINERS.write() {
        set.insert(name.to_string());
    }
}

pub(crate) fn unmark_zombie(name: &str) {
    if let Ok(mut set) = ZOMBIE_CONTAINERS.write() {
        set.remove(name);
    }
}

pub(crate) fn clear_zombies() {
    if let Ok(mut set) = ZOMBIE_CONTAINERS.write() {
        set.clear();
    }
}

pub(crate) fn is_zombie(name: &str) -> bool {
    ZOMBIE_CONTAINERS
        .read()
        .map(|set| set.contains(name))
        .unwrap_or(false)
}

fn has_any_prefix(name: &str, prefixes: &[String]) -> bool {
    prefixes
        .iter()
        .any(|prefix| has_container_prefix(name, prefix))
}

/// A program that drives a container engine.
#[derive(Debug, Clone, Copy)]
pub(crate) struct EngineCli<'a> {
    pub(crate) program: &'a str,
    pub(crate) backend: ContainerBackend,
}

const ENGINE_CLIS: &[EngineCli<'static>] = &[
    EngineCli {
        program: "container",
        backend: ContainerBackend::AppleContainer,
    },
    EngineCli {
        program: "docker",
        backend: ContainerBackend::Docker,
    },
    EngineCli {
        program: "podman",
        backend: ContainerBackend::Podman,
    },
];

impl EngineCli<'_> {
    /// Every container of the engine, those of other programs included.
    async fn list(&self) -> Result<Vec<RunningContainer>> {
        match self.backend {
            ContainerBackend::AppleContainer => list_apple_containers(self.program).await,
            ContainerBackend::Docker | ContainerBackend::Podman => {
                let containers = list_oci_containers(self.program).await?;
                Ok(containers
                    .into_iter()
                    .map(|container| container.into_running(self.backend))
                    .collect())
            },
        }
    }

    async fn stop(&self, container: &RunningContainer) -> Result<()> {
        run_on_container(self.program, &["stop"], container).await
    }

    async fn remove(&self, container: &RunningContainer) -> Result<()> {
        match self.backend {
            ContainerBackend::AppleContainer => {
                remove_apple_container(self.program, &container.name).await
            },
            ContainerBackend::Docker | ContainerBackend::Podman => {
                run_on_container(self.program, &["rm", "-f"], container).await
            },
        }
    }
}

async fn run_on_container(
    program: &str,
    args: &[&str],
    container: &RunningContainer,
) -> Result<()> {
    let output = tokio::process::Command::new(program)
        .args(args)
        .arg(&container.id)
        .output()
        .await?;
    if !output.status.success() {
        return Err(Error::message(format!(
            "{program} {} failed for {}: {}",
            args.join(" "),
            container.name,
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    Ok(())
}

/// Containers found on several engines, each with the engine that has it.
struct FoundContainers<'a> {
    containers: Vec<(EngineCli<'a>, RunningContainer)>,
    /// Why some engine, or all of them, could not be asked.
    failure: Option<Error>,
}

async fn find_containers<'a>(
    engines: &[EngineCli<'a>],
    wanted: impl Fn(&RunningContainer) -> bool,
) -> FoundContainers<'a> {
    let mut containers = Vec::new();
    let mut failure = None;
    let mut asked = false;
    // `docker` can be Podman under another name (`podman-docker`): the same
    // container then comes twice, with the same ID.
    let mut seen = HashSet::new();
    for engine in engines {
        if !is_cli_available(engine.program) {
            continue;
        }
        asked = true;
        match engine.list().await {
            Ok(listed) => containers.extend(
                listed
                    .into_iter()
                    .filter(|container| wanted(container) && seen.insert(container.id.clone()))
                    .map(|container| (*engine, container)),
            ),
            Err(error) => {
                debug!(program = engine.program, %error, "could not list the containers");
                failure = Some(error);
            },
        }
    }
    if !asked {
        failure = Some(Error::message("no container CLI available"));
    }
    FoundContainers {
        containers,
        failure,
    }
}

/// List the containers of every installed engine whose name starts with one of
/// `prefixes`. An engine that does not answer is left out.
pub async fn list_running_containers_for_prefixes(
    prefixes: &[String],
) -> Result<Vec<RunningContainer>> {
    Ok(list_containers_on(ENGINE_CLIS, prefixes).await)
}

pub(crate) async fn list_containers_on(
    engines: &[EngineCli<'_>],
    prefixes: &[String],
) -> Vec<RunningContainer> {
    find_containers(engines, |container| {
        has_any_prefix(&container.name, prefixes)
    })
    .await
    .containers
    .into_iter()
    .map(|(_, container)| container)
    .collect()
}

/// `container list --all --format json` outputs a JSON array. Each element has
/// nested fields: configuration.id, status, configuration.image.reference,
/// configuration.resources, networks[].
async fn list_apple_containers(program: &str) -> Result<Vec<RunningContainer>> {
    let output = tokio::process::Command::new(program)
        .args(["list", "--all", "--format", "json"])
        .output()
        .await?;
    if !output.status.success() {
        return Err(Error::message(format!(
            "{program} list failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    let entries: Vec<serde_json::Value> =
        serde_json::from_slice(&output.stdout).unwrap_or_default();
    Ok(entries
        .iter()
        .filter_map(apple_container)
        .filter(|container| !is_zombie(&container.name))
        .collect())
}

fn apple_container(entry: &serde_json::Value) -> Option<RunningContainer> {
    let name = entry.pointer("/configuration/id")?.as_str()?;
    let state = apple_container_run_state(entry).unwrap_or(ContainerRunState::Unknown);
    let image = entry
        .pointer("/configuration/image/reference")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let cpus = entry
        .pointer("/configuration/resources/cpus")
        .and_then(|v| v.as_u64())
        .map(|v| v as u32);
    let memory_mb = entry
        .pointer("/configuration/resources/memoryInBytes")
        .and_then(|v| v.as_u64())
        .map(|v| v / (1024 * 1024));
    // startedDate is a Core Foundation absolute time (seconds since 2001-01-01).
    // Store as unix timestamp string; the frontend formats for display.
    let started = entry
        .pointer("/status/startedDate")
        .and_then(|v| v.as_str())
        .map(String::from)
        .or_else(|| {
            entry
                .get("startedDate")
                .and_then(|v| v.as_f64())
                .map(|cf_timestamp| {
                    // Legacy CF absolute time epoch: 2001-01-01T00:00:00Z = 978307200 unix seconds.
                    let unix_secs = cf_timestamp as i64 + 978_307_200;
                    unix_secs.to_string()
                })
        });
    let addr = entry
        .pointer("/status/networks/0/ipv4Address")
        .or_else(|| entry.pointer("/networks/0/ipv4Address"))
        .and_then(|v| v.as_str())
        .map(String::from);

    Some(RunningContainer {
        id: name.to_string(),
        name: name.to_string(),
        image,
        state,
        backend: ContainerBackend::AppleContainer,
        cpus,
        memory_mb,
        started,
        addr,
    })
}

/// Columns of `ps`, as Docker and every Podman print them. Not `{{json .}}`:
/// Podman prints a list of names there, and up to 4.3 an indented array of all
/// the containers. Not tabs: Podman 3 turns them into spaces.
const OCI_LIST_FORMAT: &str = "{{.ID}}|{{.Names}}|{{.State}}|{{.Image}}|{{.CreatedAt}}";

struct OciContainer {
    id: String,
    name: String,
    /// Docker prints `exited`; Podman, depending on its version, `exited` or
    /// `Exited (0) 2 hours ago`.
    state: String,
    image: String,
    created: String,
}

impl OciContainer {
    fn parse(line: &str) -> Option<Self> {
        let mut columns = line.trim().splitn(5, '|').map(String::from);
        Some(Self {
            id: columns.next()?,
            name: columns.next()?,
            state: columns.next()?,
            image: columns.next()?,
            created: columns.next()?,
        })
    }

    fn state_is_one_of(&self, states: &[&str]) -> bool {
        let state = self.state.split_whitespace().next().unwrap_or_default();
        states.iter().any(|known| state.eq_ignore_ascii_case(known))
    }

    /// A paused container is not stopped.
    fn is_stopped(&self) -> bool {
        self.state_is_one_of(&["created", "configured", "exited", "stopped", "dead"])
    }

    fn into_running(self, backend: ContainerBackend) -> RunningContainer {
        let state = if self.state_is_one_of(&["running", "up"]) {
            ContainerRunState::Running
        } else if self.state_is_one_of(&["exited"]) {
            ContainerRunState::Exited
        } else {
            ContainerRunState::Stopped
        };
        RunningContainer {
            id: self.id,
            name: self.name,
            image: self.image,
            state,
            backend,
            cpus: None,
            memory_mb: None,
            started: Some(self.created).filter(|created| !created.is_empty()),
            addr: None,
        }
    }
}

async fn list_oci_containers(program: &str) -> Result<Vec<OciContainer>> {
    let output = tokio::process::Command::new(program)
        .args(["ps", "-a", "--format", OCI_LIST_FORMAT])
        .output()
        .await?;
    if !output.status.success() {
        return Err(Error::message(format!(
            "{program} ps failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(OciContainer::parse)
        .collect())
}

/// Disk usage summary from the container runtime.
#[derive(Debug, Clone, Serialize)]
pub struct ContainerDiskUsage {
    pub containers_total: u64,
    pub containers_active: u64,
    pub containers_size_bytes: u64,
    pub containers_reclaimable_bytes: u64,
    pub images_total: u64,
    pub images_active: u64,
    pub images_size_bytes: u64,
}

/// Query container runtime disk usage.
///
/// Uses `container system df --format json` for Apple Container,
/// falls back to `docker system df --format json` for Docker.
pub async fn container_disk_usage() -> Result<ContainerDiskUsage> {
    // Try Apple Container first.
    if is_cli_available("container") {
        let output = tokio::process::Command::new("container")
            .args(["system", "df", "--format", "json"])
            .output()
            .await;
        if let Ok(output) = output
            && output.status.success()
        {
            let stdout = String::from_utf8_lossy(&output.stdout);
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&stdout) {
                let c = json.get("containers").cloned().unwrap_or_default();
                let i = json.get("images").cloned().unwrap_or_default();
                return Ok(ContainerDiskUsage {
                    containers_total: c.get("total").and_then(|v| v.as_u64()).unwrap_or(0),
                    containers_active: c.get("active").and_then(|v| v.as_u64()).unwrap_or(0),
                    containers_size_bytes: c
                        .get("sizeInBytes")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0),
                    containers_reclaimable_bytes: c
                        .get("reclaimable")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0),
                    images_total: i.get("total").and_then(|v| v.as_u64()).unwrap_or(0),
                    images_active: i.get("active").and_then(|v| v.as_u64()).unwrap_or(0),
                    images_size_bytes: i.get("sizeInBytes").and_then(|v| v.as_u64()).unwrap_or(0),
                });
            }
        }
    }

    // Fallback: Docker/Podman `<cli> system df --format json` (one JSON per line per type).
    for cli in OCI_COMPATIBLE_CLIS {
        if !is_cli_available(cli) {
            continue;
        }
        let output = tokio::process::Command::new(cli)
            .args(["system", "df", "--format", "{{json .}}"])
            .output()
            .await;
        if let Ok(output) = output
            && output.status.success()
        {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let mut usage = ContainerDiskUsage {
                containers_total: 0,
                containers_active: 0,
                containers_size_bytes: 0,
                containers_reclaimable_bytes: 0,
                images_total: 0,
                images_active: 0,
                images_size_bytes: 0,
            };
            for line in stdout.lines() {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(line.trim()) {
                    let rtype = json.get("Type").and_then(|v| v.as_str()).unwrap_or("");
                    let total = json.get("TotalCount").and_then(|v| v.as_u64()).unwrap_or(0);
                    let active = json.get("Active").and_then(|v| v.as_u64()).unwrap_or(0);
                    let size = json.get("Size").and_then(|v| v.as_u64()).unwrap_or(0);
                    let reclaimable = json
                        .get("Reclaimable")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0);
                    match rtype {
                        "Containers" => {
                            usage.containers_total = total;
                            usage.containers_active = active;
                            usage.containers_size_bytes = size;
                            usage.containers_reclaimable_bytes = reclaimable;
                        },
                        "Images" => {
                            usage.images_total = total;
                            usage.images_active = active;
                            usage.images_size_bytes = size;
                        },
                        _ => {},
                    }
                }
            }
            return Ok(usage);
        }
    }

    Err(Error::message("no container CLI available for disk usage"))
}

/// Remove all containers whose name starts with `container_prefix`, on every
/// installed engine.
///
/// Returns the number of containers removed.
pub async fn clean_all_containers(container_prefix: &str) -> Result<usize> {
    Ok(clean_containers_on(ENGINE_CLIS, container_prefix).await)
}

pub(crate) async fn clean_containers_on(
    engines: &[EngineCli<'_>],
    container_prefix: &str,
) -> usize {
    let found = find_containers(engines, |container| {
        has_container_prefix(&container.name, container_prefix)
    })
    .await;
    let mut removed = 0;
    for (engine, container) in &found.containers {
        // Stop running containers first.
        if container.state == ContainerRunState::Running {
            let _ = engine.stop(container).await;
        }
        match engine.remove(container).await {
            Ok(()) => removed += 1,
            Err(e) => {
                warn!(name = %container.name, %e, "failed to remove container during clean all");
            },
        }
    }
    removed
}

/// Stop the container `name` of `backend`, or of every engine that has one.
///
/// Safety: callers must validate that `name` starts with the expected prefix
/// to prevent stopping arbitrary containers.
pub async fn stop_container(name: &str, backend: Option<ContainerBackend>) -> Result<()> {
    stop_container_on(ENGINE_CLIS, name, backend).await
}

pub(crate) async fn stop_container_on(
    engines: &[EngineCli<'_>],
    name: &str,
    backend: Option<ContainerBackend>,
) -> Result<()> {
    let containers = containers_named(engines, name, backend).await?;
    if containers.is_empty() {
        return Err(Error::message(format!("no container named {name}")));
    }
    for (engine, container) in &containers {
        engine.stop(container).await?;
    }
    Ok(())
}

/// Remove (force) the container `name` of `backend`, or of every engine that
/// has one. Succeeds when it is already gone.
///
/// Safety: callers must validate that `name` starts with the expected prefix
/// to prevent removing arbitrary containers.
pub async fn remove_container(name: &str, backend: Option<ContainerBackend>) -> Result<()> {
    remove_container_on(ENGINE_CLIS, name, backend).await
}

pub(crate) async fn remove_container_on(
    engines: &[EngineCli<'_>],
    name: &str,
    backend: Option<ContainerBackend>,
) -> Result<()> {
    for (engine, container) in &containers_named(engines, name, backend).await? {
        engine.remove(container).await?;
    }
    Ok(())
}

/// The program that runs commands in the running container `name`, of `backend`
/// when given: the engine that has it, which the sandbox setting may not be.
pub async fn running_container_cli(
    name: &str,
    backend: Option<ContainerBackend>,
) -> Result<&'static str> {
    running_container_cli_on(ENGINE_CLIS, name, backend).await
}

pub(crate) async fn running_container_cli_on<'a>(
    engines: &[EngineCli<'a>],
    name: &str,
    backend: Option<ContainerBackend>,
) -> Result<&'a str> {
    containers_named(engines, name, backend)
        .await?
        .into_iter()
        .find(|(_, container)| container.state == ContainerRunState::Running)
        .map(|(engine, _)| engine.program)
        .ok_or_else(|| Error::message(format!("no running container named {name}")))
}

/// The containers called `name`: a session that changed engine has one on each.
async fn containers_named<'a>(
    engines: &[EngineCli<'a>],
    name: &str,
    backend: Option<ContainerBackend>,
) -> Result<Vec<(EngineCli<'a>, RunningContainer)>> {
    let engines: Vec<EngineCli<'a>> = engines
        .iter()
        .copied()
        .filter(|engine| backend.is_none_or(|backend| engine.backend == backend))
        .collect();
    let found = find_containers(&engines, |container| container.name == name).await;
    match found.failure {
        Some(error) if found.containers.is_empty() => Err(error),
        _ => Ok(found.containers),
    }
}

async fn remove_apple_container(program: &str, name: &str) -> Result<()> {
    let output = tokio::process::Command::new(program)
        .args(["rm", "-f", name])
        .output()
        .await;
    if let Ok(ref o) = output
        && o.status.success()
    {
        unmark_zombie(name);
        return Ok(());
    }

    // rm failed — inspect to classify the ghost container.
    let inspect = tokio::process::Command::new(program)
        .args(["inspect", name, "--format", "json"])
        .output()
        .await;
    match inspect {
        Ok(ref ins) if ins.status.success() => {
            let stdout = String::from_utf8_lossy(&ins.stdout);
            let status = apple_container_run_state_from_inspect(&stdout);
            if status == Some(ContainerRunState::Running) {
                // Container is genuinely running — return the rm error.
                let stderr = output
                    .as_ref()
                    .map(|o| String::from_utf8_lossy(&o.stderr).to_string())
                    .unwrap_or_default();
                return Err(Error::message(format!(
                    "container rm failed for running container {name}: {}",
                    stderr.trim()
                )));
            }
            // Stopped/exited/unknown — ghost container, mark as zombie.
            warn!(
                name,
                ?status,
                "container rm -f failed for stopped container, marking as zombie"
            );
            mark_zombie(name);
            Ok(())
        },
        _ => {
            // Inspect failed (not found) — container is already gone,
            // mark as zombie so it's filtered from stale list results.
            mark_zombie(name);
            Ok(())
        },
    }
}

/// Bring the container engine back to a clean state.
///
/// Apple Container's service is restarted (`container system stop`, then
/// `start`), which clears ghost containers and corrupted state: every container
/// stops, none is deleted. Antre does not restart Docker or Podman: there, it
/// deletes the stopped containers named after one of `prefixes`.
pub async fn restart_container_daemon(prefixes: &[String]) -> Result<()> {
    if is_cli_available("container") {
        let stop = tokio::process::Command::new("container")
            .args(["system", "stop"])
            .output()
            .await?;
        if !stop.status.success() {
            let stderr = String::from_utf8_lossy(&stop.stderr);
            return Err(Error::message(format!(
                "container system stop failed: {}",
                stderr.trim()
            )));
        }
        let start = tokio::process::Command::new("container")
            .args(["system", "start"])
            .output()
            .await?;
        if !start.status.success() {
            let stderr = String::from_utf8_lossy(&start.stderr);
            return Err(Error::message(format!(
                "container system start failed: {}",
                stderr.trim()
            )));
        }
        clear_zombies();
        return Ok(());
    }
    let removed = remove_stopped_containers(OCI_COMPATIBLE_CLIS, prefixes).await?;
    info!(removed, "removed stopped containers");
    Ok(())
}

/// Delete the stopped containers named after one of `prefixes`, on each
/// Docker-compatible engine of `clis`, and return how many were deleted.
///
/// Engines' own `container prune` is not an option: it deletes the stopped
/// containers of every program, and cannot filter on the name.
pub(crate) async fn remove_stopped_containers(clis: &[&str], prefixes: &[String]) -> Result<usize> {
    let mut removed = None;
    let mut failure = Error::message("no container CLI available to remove stopped containers");
    for cli in clis {
        if !is_cli_available(cli) {
            continue;
        }
        match remove_stopped_containers_of(cli, prefixes).await {
            Ok(count) => removed = Some(removed.unwrap_or(0) + count),
            Err(error) => {
                warn!(cli, %error, "failed to remove stopped containers");
                failure = error;
            },
        }
    }
    removed.ok_or(failure)
}

async fn remove_stopped_containers_of(cli: &str, prefixes: &[String]) -> Result<usize> {
    let ids: Vec<String> = list_oci_containers(cli)
        .await?
        .into_iter()
        .filter(|container| has_any_prefix(&container.name, prefixes) && container.is_stopped())
        .map(|container| container.id)
        .collect();
    if ids.is_empty() {
        return Ok(0);
    }

    // By ID and without `-f`: a container started or recreated under the same
    // name since the listing is kept.
    let remove = tokio::process::Command::new(cli)
        .arg("rm")
        .args(&ids)
        .output()
        .await?;
    if !remove.status.success() {
        warn!(
            cli,
            stderr = %String::from_utf8_lossy(&remove.stderr).trim(),
            "some stopped containers were not removed"
        );
    }
    let removed = String::from_utf8_lossy(&remove.stdout);
    Ok(removed
        .lines()
        .filter(|line| !line.trim().is_empty())
        .count())
}

pub(crate) fn apple_container_run_state_from_inspect(stdout: &str) -> Option<ContainerRunState> {
    let inspect = stdout.trim();
    if inspect.is_empty() || inspect == "[]" {
        return None;
    }

    let entries = serde_json::from_str::<Vec<serde_json::Value>>(inspect).ok()?;
    entries.first().and_then(apple_container_run_state)
}

pub(crate) fn is_apple_container_service_error(stderr: &str) -> bool {
    stderr.contains("XPC connection error") || stderr.contains("Connection invalid")
}

pub(crate) fn is_apple_container_exists_error(stderr: &str) -> bool {
    stderr.contains("already exists") || stderr.contains("exists: \"container with id")
}

pub(crate) fn is_apple_container_daemon_stale_error(text: &str) -> bool {
    // Both patterns are required — `NSPOSIXErrorDomain` alone can appear in
    // benign log-fetching errors (Code=2 "No such file or directory") when a
    // container vanishes. The stale-daemon signature is specifically EINVAL:
    // `NSPOSIXErrorDomain Code=22 "Invalid argument"`.
    text.contains("NSPOSIXErrorDomain") && text.contains("Invalid argument")
}

pub(crate) fn is_apple_container_corruption_error(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    is_apple_container_service_error(stderr)
        || is_apple_container_exists_error(stderr)
        || is_apple_container_daemon_stale_error(stderr)
        || lower.contains("failed to bootstrap container")
        || lower.contains("config.json")
        || lower.contains("vm never booted")
}

pub(crate) fn should_use_docker_backend(
    docker_cli_available: bool,
    docker_daemon_available: bool,
) -> bool {
    docker_cli_available && docker_daemon_available
}

/// How long a container runtime may take to answer a probe before startup
/// treats it as unavailable. A hung Docker Desktop otherwise blocks `docker
/// info` (and gateway startup) for minutes.
pub(crate) const RUNTIME_PROBE_TIMEOUT: std::time::Duration =
    antre_config::process_probe::RUNTIME_COMMAND_TIMEOUT;

pub(crate) fn is_docker_daemon_available() -> bool {
    antre_config::process_probe::output_within(
        "docker",
        &["info", "--format", "{{.OSType}}"],
        RUNTIME_PROBE_TIMEOUT,
    )
    .is_some_and(|output| output.status.success() && daemon_runs_linux_containers(&output.stdout))
}

/// Sandbox images are Linux images. Docker on Windows can be switched to
/// Windows containers, where they cannot run.
pub(crate) fn daemon_runs_linux_containers(os_type: &[u8]) -> bool {
    String::from_utf8_lossy(os_type).trim() == "linux"
}

/// Check whether a CLI tool is available on PATH.
pub fn is_cli_available(name: &str) -> bool {
    command_succeeds_within(name, &["--version"], RUNTIME_PROBE_TIMEOUT)
}

/// Whether `program args` exited successfully within `timeout`. A command
/// still running at the deadline is killed and counts as a failure.
pub(crate) fn command_succeeds_within(
    program: &str,
    args: &[&str],
    timeout: std::time::Duration,
) -> bool {
    antre_config::process_probe::output_within(program, args, timeout)
        .is_some_and(|output| output.status.success())
}

/// Return the name of the container CLI to use for OCI image operations
/// (`docker run`, `docker build`, etc.).
///
/// Prefers `podman` (daemonless) when available, falls back to `docker`.
/// The result is cached after the first call.
pub fn container_cli() -> &'static str {
    static CLI: std::sync::OnceLock<&str> = std::sync::OnceLock::new();
    CLI.get_or_init(|| {
        if is_cli_available("podman") {
            "podman"
        } else {
            "docker"
        }
    })
}
