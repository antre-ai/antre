//! Resolve the daemon the window shows: attach, spawn, embed or go remote.

use std::path::PathBuf;

use {
    antre_client::{Endpoint, TlsTrust},
    anyhow::Context,
    secrecy::SecretString,
    url::Url,
};

use crate::{
    cli::{Mode, SidecarOptions},
    pairing, probe,
    sidecar::{self, IsolatedDirs, Sidecar, SidecarEvent},
};

/// The daemon the window is pointed at, and what keeps it alive.
pub struct Connection {
    pub url: Url,
    pub kind: &'static str,
    pub sidecar: Option<Sidecar>,
    pub events: EventAccess,
}

/// How the shell itself can listen to the daemon's events (for native
/// notifications), apart from the window.
#[derive(Clone)]
pub enum EventAccess {
    /// A daemon on this machine: the shell mints its own scoped key with
    /// `binary` (see `shell_key`).
    Local {
        endpoint: Endpoint,
        binary: PathBuf,
        dirs: Option<IsolatedDirs>,
    },
    /// A remote daemon, with the key from `ANTRE_API_KEY`.
    Remote {
        endpoint: Endpoint,
        api_key: SecretString,
    },
    /// No credentials the shell can use; the reason is logged.
    Unavailable(&'static str),
}

/// `app_data` is the shell's own data directory (isolated sidecars live
/// there). `on_event` hears about sidecar crash recoveries.
pub async fn connect(
    mode: Mode,
    app_data: PathBuf,
    on_event: impl Fn(SidecarEvent) + Send + 'static,
) -> anyhow::Result<Connection> {
    match mode {
        // The default is a sidecar on the user's own config. A daemon
        // already running on that config is reused: two daemons cannot share
        // one database.
        Mode::Auto => {
            if let Some(endpoint) = running_local_daemon().await {
                let events = match locate_antre(None) {
                    Some(binary) => EventAccess::Local {
                        endpoint: endpoint.clone(),
                        binary,
                        dirs: None,
                    },
                    None => EventAccess::Unavailable("no `antre` binary to mint a key with"),
                };
                return Ok(Connection {
                    url: endpoint.base_url().clone(),
                    kind: "local daemon",
                    sidecar: None,
                    events,
                });
            }
            spawn_sidecar(SidecarOptions::default(), &app_data, on_event).await
        },
        Mode::Sidecar(options) => spawn_sidecar(options, &app_data, on_event).await,
        Mode::Remote { url, api_key } => {
            let health = probe::health(&url)
                .await
                .with_context(|| format!("{url} does not answer /health"))?;
            tracing::info!(%url, version = health.version, "remote daemon reachable");
            // Without a key (the default), the window opens the daemon's
            // pairing page: the user types or shows a short code, approved
            // from a device that is already signed in. An admin key, meant
            // for unattended setups, opens the UI already signed in.
            let target = match &api_key {
                None => desktop_pairing_url(&url)?,
                Some(api_key) => match probe::session_ticket(&url, api_key).await? {
                    probe::SessionTicket::Redeem(redeem) => redeem,
                    probe::SessionTicket::NotAdmin => {
                        tracing::warn!("the API key lacks operator.admin; pair the window instead");
                        desktop_pairing_url(&url)?
                    },
                    probe::SessionTicket::Rejected => {
                        anyhow::bail!("{url} rejected the API key")
                    },
                },
            };
            let events = match api_key {
                Some(api_key) => EventAccess::Remote {
                    endpoint: Endpoint::parse(url.as_str(), TlsTrust::System)?,
                    api_key,
                },
                None => EventAccess::Unavailable("a paired remote window gives the shell no key"),
            };
            Ok(Connection {
                url: target,
                kind: "remote daemon",
                sidecar: None,
                events,
            })
        },
        Mode::Embedded { port } => embedded(port, &app_data).await,
        Mode::Bench { .. } => anyhow::bail!("bench mode has no daemon"),
    }
}

/// The daemon configured in `~/.antre/antre.toml`, when it answers over
/// plain HTTP. A TLS daemon is skipped: its self-signed certificate is not
/// trusted by the system WebView unless the local CA was installed.
async fn running_local_daemon() -> Option<Endpoint> {
    let local = antre_client::local::local_daemon()?;
    if local.endpoint.is_tls() {
        tracing::info!("local daemon uses TLS; starting a sidecar instead");
        return None;
    }
    probe::health(local.endpoint.base_url())
        .await
        .ok()
        .map(|_| local.endpoint)
}

/// The `antre` binary: `explicit`, next to the shell, `ANTRE_BIN`, `PATH`.
fn locate_antre(explicit: Option<&std::path::Path>) -> Option<PathBuf> {
    let beside_exe = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(std::path::Path::to_path_buf));
    sidecar::find_antre(
        explicit,
        beside_exe.as_deref(),
        std::env::var_os("ANTRE_BIN"),
        std::env::var_os("PATH"),
    )
}

async fn spawn_sidecar(
    options: SidecarOptions,
    app_data: &std::path::Path,
    on_event: impl Fn(SidecarEvent) + Send + 'static,
) -> anyhow::Result<Connection> {
    let binary = locate_antre(options.binary.as_deref())
        .context("no `antre` binary found (pass --antre PATH or set ANTRE_BIN)")?;
    let dirs = options.isolated.then(|| isolated_dirs(app_data));
    let sidecar = sidecar::start(binary.clone(), dirs.clone(), on_event).await?;
    let events = EventAccess::Local {
        endpoint: Endpoint::parse(sidecar.base.as_str(), TlsTrust::System)?,
        binary,
        dirs,
    };
    Ok(Connection {
        url: sidecar.base.clone(),
        kind: "sidecar daemon",
        sidecar: Some(sidecar),
        events,
    })
}

fn isolated_dirs(app_data: &std::path::Path) -> IsolatedDirs {
    IsolatedDirs {
        config: app_data.join("daemon").join("config"),
        data: app_data.join("daemon").join("data"),
    }
}

#[cfg(feature = "embedded")]
async fn embedded(port: Option<u16>, app_data: &std::path::Path) -> anyhow::Result<Connection> {
    let url = crate::embedded::start(port, isolated_dirs(app_data)).await?;
    Ok(Connection {
        url,
        kind: "embedded gateway",
        sidecar: None,
        events: EventAccess::Unavailable("the embedded gateway has no notifications yet"),
    })
}

#[cfg(not(feature = "embedded"))]
async fn embedded(_port: Option<u16>, _app_data: &std::path::Path) -> anyhow::Result<Connection> {
    anyhow::bail!("this build has no embedded gateway (rebuild with --features embedded)")
}

fn desktop_pairing_url(base: &Url) -> anyhow::Result<Url> {
    pairing::pairing_url(
        base,
        &pairing::device_name(std::env::consts::OS),
        pairing::DeviceKind::Desktop,
    )
}
