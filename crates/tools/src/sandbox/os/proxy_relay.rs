//! Bridge from a bubblewrap sandbox to the egress proxy on the host loopback.
//!
//! A bubblewrap sandbox has its own network namespace: only its own loopback
//! exists, so the host's `127.0.0.1:<proxy port>` is unreachable. The bridge
//! has two halves joined by a Unix socket bound into the sandbox:
//!
//! - on the host, [`HostProxyBridge`] accepts on the socket and connects each
//!   stream to the egress proxy;
//! - inside the sandbox, the relay (the Antre binary started with
//!   [`RELAY_SUBCOMMAND`]) listens on the sandbox's `127.0.0.1:<proxy port>`,
//!   forwards each connection to the socket, and runs the command.
//!
//! Nothing else crosses: the sandbox can reach the proxy and nothing more,
//! the proxy still filters by domain and writes the audit log.

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    sync::OnceLock,
};
#[cfg(unix)]
use std::{
    io,
    net::{Ipv4Addr, Shutdown, TcpListener, TcpStream},
    os::unix::net::UnixStream,
};

use tracing::debug;

/// First argument that makes the Antre binary run as the in-sandbox relay.
pub const RELAY_SUBCOMMAND: &str = "__sandbox-proxy-relay";

/// Where the host socket appears inside the sandbox.
pub const SANDBOX_SOCKET_PATH: &str = "/run/antre/egress-proxy.sock";

const ENV_PORT: &str = "ANTRE_PROXY_RELAY_PORT";
const ENV_SOCKET: &str = "ANTRE_PROXY_RELAY_SOCKET";
const ENV_COMMAND: &str = "ANTRE_PROXY_RELAY_COMMAND";

/// How to start the relay inside the sandbox: a program visible there and
/// the arguments that select the relay mode. Its parameters travel in the
/// environment (see [`RelayLaunch::env`]), so a test binary can act as the
/// relay too.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelayProgram {
    pub program: PathBuf,
    pub args: Vec<String>,
}

static RELAY_PROGRAM: OnceLock<RelayProgram> = OnceLock::new();

/// Declare the program that can act as the relay. The Antre binary does this
/// at startup; without it bubblewrap keeps `trusted` networking blocked.
/// Later calls are ignored.
pub fn register_relay_program(program: RelayProgram) {
    let _ = RELAY_PROGRAM.set(program);
}

/// Register the running executable, which handles [`RELAY_SUBCOMMAND`] via
/// [`run_if_invoked`].
pub fn register_current_exe() {
    match std::env::current_exe() {
        Ok(program) => register_relay_program(RelayProgram {
            program,
            args: vec![RELAY_SUBCOMMAND.to_string()],
        }),
        Err(error) => {
            debug!(%error, "sandbox proxy relay unavailable: current executable unknown");
        },
    }
}

#[must_use]
pub fn relay_program() -> Option<&'static RelayProgram> {
    RELAY_PROGRAM.get()
}

/// Run as the relay when the process was started with [`RELAY_SUBCOMMAND`].
/// Returns the exit code to exit with, or `None` for a normal start.
#[cfg(unix)]
#[must_use]
pub fn run_if_invoked(mut args: impl Iterator<Item = OsString>) -> Option<i32> {
    let _program = args.next();
    if args.next()? != RELAY_SUBCOMMAND {
        return None;
    }
    Some(run_from_env().unwrap_or(2))
}

/// The relay needs Unix sockets; elsewhere the process always starts normally.
#[cfg(not(unix))]
#[must_use]
pub fn run_if_invoked(_args: impl Iterator<Item = OsString>) -> Option<i32> {
    None
}

#[cfg(unix)]
/// Run the relay from its environment parameters, or `None` when they are
/// absent. Errors are reported on stderr, which the sandboxed command shares.
#[must_use]
pub fn run_from_env() -> Option<i32> {
    let port = std::env::var(ENV_PORT).ok()?;
    let socket = std::env::var_os(ENV_SOCKET)?;
    let command = std::env::var(ENV_COMMAND).ok()?;
    let Ok(port) = port.parse::<u16>() else {
        eprintln!("antre sandbox relay: invalid port {port:?}");
        return Some(2);
    };
    let shell = ["/bin/sh".to_string(), "-c".to_string(), command];
    match run_relay(port, Path::new(&socket), &shell) {
        Ok(code) => Some(code),
        Err(error) => {
            eprintln!("antre sandbox relay: {error}");
            Some(2)
        },
    }
}

/// Listen on `127.0.0.1:port`, forward every connection to `socket`, and run
/// `command` until it exits. Returns its exit code (128 + signal when killed).
#[cfg(unix)]
pub fn run_relay(port: u16, socket: &Path, command: &[String]) -> io::Result<i32> {
    let (program, args) = command
        .split_first()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "empty command"))?;
    // Bound before the command starts, so its first request cannot race it.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))?;
    let socket = socket.to_path_buf();
    std::thread::spawn(move || accept_loop(&listener, &socket));

    let status = std::process::Command::new(program)
        .args(args)
        .env_remove(ENV_PORT)
        .env_remove(ENV_SOCKET)
        .env_remove(ENV_COMMAND)
        .status()?;
    Ok(exit_code(status))
}

#[cfg(unix)]
fn exit_code(status: std::process::ExitStatus) -> i32 {
    use std::os::unix::process::ExitStatusExt;
    status
        .code()
        .or_else(|| status.signal().map(|signal| 128 + signal))
        .unwrap_or(1)
}

#[cfg(unix)]
fn accept_loop(listener: &TcpListener, socket: &Path) {
    for stream in listener.incoming().flatten() {
        // A failed connection to the host only drops this client.
        let Ok(upstream) = UnixStream::connect(socket) else {
            continue;
        };
        let _ = pipe(stream, upstream);
    }
}

/// Copy both directions on their own threads, closing each write side when
/// its reader reaches EOF so half-closed HTTP exchanges finish.
#[cfg(unix)]
fn pipe(client: TcpStream, upstream: UnixStream) -> io::Result<()> {
    let (mut client_read, mut upstream_write) = (client.try_clone()?, upstream.try_clone()?);
    std::thread::spawn(move || {
        let _ = io::copy(&mut client_read, &mut upstream_write);
        let _ = upstream_write.shutdown(Shutdown::Write);
    });
    let (mut upstream_read, mut client_write) = (upstream, client);
    std::thread::spawn(move || {
        let _ = io::copy(&mut upstream_read, &mut client_write);
        let _ = client_write.shutdown(Shutdown::Write);
    });
    Ok(())
}

/// What `bwrap` needs to start a command behind the relay.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelayLaunch<'a> {
    pub relay: &'a RelayProgram,
    /// Host path of the [`HostProxyBridge`] socket.
    pub host_socket: &'a Path,
    pub port: u16,
}

impl RelayLaunch<'_> {
    /// Environment parameters for the relay; `command` is the shell command
    /// it runs.
    #[must_use]
    pub fn env(&self, command: &str) -> Vec<(String, String)> {
        vec![
            (ENV_PORT.to_string(), self.port.to_string()),
            (ENV_SOCKET.to_string(), SANDBOX_SOCKET_PATH.to_string()),
            (ENV_COMMAND.to_string(), command.to_string()),
        ]
    }
}

/// Host half: a Unix socket whose connections are forwarded to the egress
/// proxy on `127.0.0.1:<port>`. Stops and removes its socket when dropped.
#[cfg(unix)]
pub struct HostProxyBridge {
    dir: tempfile::TempDir,
    task: tokio::task::JoinHandle<()>,
}

#[cfg(unix)]
impl HostProxyBridge {
    /// Socket file name inside the bridge's private directory.
    const SOCKET_NAME: &'static str = "proxy.sock";

    /// Listen on a fresh socket in a private temporary directory. Unix
    /// socket paths are limited to ~100 bytes, so it does not live under the
    /// data directory.
    pub fn start(proxy_port: u16) -> io::Result<Self> {
        let dir = tempfile::Builder::new().prefix("antre-relay-").tempdir()?;
        let listener = tokio::net::UnixListener::bind(dir.path().join(Self::SOCKET_NAME))?;
        let task = tokio::spawn(async move {
            while let Ok((mut inbound, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let Ok(mut proxy) =
                        tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, proxy_port)).await
                    else {
                        return;
                    };
                    let _ = tokio::io::copy_bidirectional(&mut inbound, &mut proxy).await;
                });
            }
        });
        Ok(Self { dir, task })
    }

    #[must_use]
    pub fn socket_path(&self) -> PathBuf {
        self.dir.path().join(Self::SOCKET_NAME)
    }
}

#[cfg(unix)]
impl Drop for HostProxyBridge {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[cfg(all(test, unix))]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        std::io::{Read, Write},
    };

    /// Answers every connection with a fixed body, like a proxy would.
    fn fake_proxy() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut buf = [0u8; 256];
                let read = stream.read(&mut buf).unwrap_or(0);
                let _ = stream.write_all(b"proxied:");
                let _ = stream.write_all(&buf[..read]);
            }
        });
        port
    }

    fn free_port() -> u16 {
        TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    }

    #[test]
    fn only_the_subcommand_starts_the_relay() {
        let args = |list: &[&str]| list.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(
            run_if_invoked(args(&["antre", "gateway"]).into_iter()),
            None
        );
        assert_eq!(run_if_invoked(args(&["antre"]).into_iter()), None);
    }

    #[test]
    fn launch_env_points_at_the_in_sandbox_socket() {
        let relay = RelayProgram {
            program: PathBuf::from("/usr/bin/antre"),
            args: vec![RELAY_SUBCOMMAND.into()],
        };
        let launch = RelayLaunch {
            relay: &relay,
            host_socket: Path::new("/tmp/antre-relay-x/proxy.sock"),
            port: 18791,
        };
        let env = launch.env("echo hi");
        let get = |key: &str| env.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str());
        assert_eq!(get(ENV_PORT), Some("18791"));
        assert_eq!(get(ENV_SOCKET), Some(SANDBOX_SOCKET_PATH));
        assert_eq!(get(ENV_COMMAND), Some("echo hi"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn relay_and_bridge_carry_a_connection_to_the_proxy() {
        let proxy_port = fake_proxy();
        let bridge = HostProxyBridge::start(proxy_port).unwrap();
        let socket = bridge.socket_path();
        let relay_port = free_port();

        let relay = std::thread::spawn(move || {
            run_relay(relay_port, &socket, &["sleep".into(), "3".into()]).unwrap()
        });
        let response = tokio::task::spawn_blocking(move || {
            let mut stream = (0..50)
                .find_map(|_| {
                    TcpStream::connect(("127.0.0.1", relay_port))
                        .ok()
                        .or_else(|| {
                            std::thread::sleep(std::time::Duration::from_millis(20));
                            None
                        })
                })
                .expect("relay listening");
            stream.write_all(b"GET /").unwrap();
            stream.shutdown(Shutdown::Write).unwrap();
            let mut response = String::new();
            stream.read_to_string(&mut response).unwrap();
            response
        })
        .await
        .unwrap();
        assert_eq!(response, "proxied:GET /");
        assert_eq!(relay.join().unwrap(), 0);
    }

    #[test]
    fn relay_returns_the_command_exit_code() {
        let socket = Path::new("/nonexistent/proxy.sock");
        let code = run_relay(free_port(), socket, &[
            "/bin/sh".into(),
            "-c".into(),
            "exit 7".into(),
        ])
        .unwrap();
        assert_eq!(code, 7);
    }

    #[test]
    fn bridge_socket_is_removed_on_drop() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let socket = runtime.block_on(async {
            let bridge = HostProxyBridge::start(free_port()).unwrap();
            let socket = bridge.socket_path();
            assert!(socket.exists());
            socket
        });
        assert!(!socket.exists());
    }
}
