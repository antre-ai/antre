//! The host shell that runs command strings (agent `exec`, hooks, context
//! commands): `sh -c` on Unix, PowerShell on Windows.
//!
//! Windows has no POSIX shell by default. PowerShell 7 (`pwsh`) is used when
//! installed, else Windows PowerShell 5.1, which ships with every supported
//! Windows release. Both understand the common file commands models reach for
//! (`ls`, `cat`, `rm`, `mkdir`), and the agent is told which one runs (see
//! [`HostShell::describe`]). `[tools.exec] shell` overrides the choice.

use std::{ffi::OsStr, path::PathBuf, sync::OnceLock};

use {
    serde::{Deserialize, Serialize},
    tracing::warn,
};

/// Shell requested in the config (`[tools.exec] shell`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShellPreference {
    /// `sh` on Unix; `pwsh` when installed on Windows, else `powershell.exe`.
    #[default]
    Auto,
    Sh,
    Pwsh,
    /// Windows PowerShell 5.1 (`powershell.exe`).
    PowerShell,
}

/// Which shell runs command strings on this host.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostShell {
    /// `sh -c <command>`.
    Posix,
    /// `pwsh -NoLogo -NoProfile -NonInteractive -Command <command>`.
    Pwsh,
    /// `powershell.exe -NoLogo -NoProfile -NonInteractive -Command <command>`.
    WindowsPowerShell,
}

static HOST_SHELL: OnceLock<HostShell> = OnceLock::new();

impl HostShell {
    /// The shell of this process: the one [`configure_host_shell`] chose, or
    /// the platform default when it was not called.
    #[must_use]
    pub fn current() -> Self {
        *HOST_SHELL.get_or_init(|| Self::resolve(ShellPreference::Auto, find_program))
    }

    /// Shell for `preference`. `find` locates a program on `PATH`; an
    /// explicit preference whose program is missing falls back to `Auto`.
    #[must_use]
    pub fn resolve(preference: ShellPreference, find: impl Fn(&str) -> Option<PathBuf>) -> Self {
        let requested = match preference {
            ShellPreference::Auto => None,
            ShellPreference::Sh => Some(Self::Posix),
            ShellPreference::Pwsh => Some(Self::Pwsh),
            ShellPreference::PowerShell => Some(Self::WindowsPowerShell),
        };
        if let Some(shell) = requested {
            if find(shell.program()).is_some() {
                return shell;
            }
            warn!(
                shell = shell.program(),
                "configured shell not found in PATH; using the platform default"
            );
        }
        if !cfg!(windows) {
            Self::Posix
        } else if find(Self::Pwsh.program()).is_some() {
            Self::Pwsh
        } else {
            Self::WindowsPowerShell
        }
    }

    /// Executable name, resolved through `PATH`.
    #[must_use]
    pub const fn program(self) -> &'static str {
        match self {
            Self::Posix => "sh",
            Self::Pwsh => "pwsh",
            Self::WindowsPowerShell => "powershell.exe",
        }
    }

    #[must_use]
    pub const fn is_powershell(self) -> bool {
        matches!(self, Self::Pwsh | Self::WindowsPowerShell)
    }

    /// Arguments placed before the command string.
    #[must_use]
    pub const fn leading_args(self) -> &'static [&'static str] {
        match self {
            Self::Posix => &["-c"],
            Self::Pwsh | Self::WindowsPowerShell => {
                &["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]
            },
        }
    }

    /// One line for tool descriptions and prompts, so the model writes
    /// commands for the shell that will actually run them.
    #[must_use]
    pub const fn describe(self) -> &'static str {
        match self {
            Self::Posix => "Commands run with `sh -c`.",
            Self::Pwsh => {
                "Commands run in PowerShell 7 (`pwsh -Command`): use PowerShell syntax \
                 (`;` or `&&` between commands, `$env:NAME` for variables), not bash."
            },
            Self::WindowsPowerShell => {
                "Commands run in Windows PowerShell 5.1 (`powershell.exe -Command`): use \
                 PowerShell syntax (`;` between commands, `$env:NAME` for variables; `&&` and \
                 `||` do not exist in this version), not bash."
            },
        }
    }

    /// Full argument list (program excluded) for `command`.
    #[must_use]
    pub fn args(self, command: &str) -> Vec<&OsStr> {
        self.leading_args()
            .iter()
            .map(OsStr::new)
            .chain(std::iter::once(OsStr::new(command)))
            .collect()
    }

    /// A `std` command that runs `command` in this shell.
    #[must_use]
    pub fn std_command(self, command: &str) -> std::process::Command {
        let mut cmd = std::process::Command::new(self.program());
        cmd.args(self.args(command));
        cmd
    }

    /// A `tokio` command that runs `command` in this shell.
    #[must_use]
    pub fn tokio_command(self, command: &str) -> tokio::process::Command {
        let mut cmd = tokio::process::Command::new(self.program());
        cmd.args(self.args(command));
        cmd
    }
}

fn find_program(program: &str) -> Option<PathBuf> {
    which::which(program).ok()
}

/// Fix the shell of this process from the config. Call once at startup,
/// before anything runs a command: later calls keep the first choice.
pub fn configure_host_shell(preference: ShellPreference) -> HostShell {
    let chosen = HostShell::resolve(preference, find_program);
    let current = *HOST_SHELL.get_or_init(|| chosen);
    if current != chosen {
        warn!(
            configured = chosen.program(),
            active = current.program(),
            "host shell already in use; the configured shell applies after a restart"
        );
    }
    current
}

/// [`HostShell::current`]`.tokio_command(command)`.
#[must_use]
pub fn shell_command(command: &str) -> tokio::process::Command {
    HostShell::current().tokio_command(command)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn found(names: &'static [&'static str]) -> impl Fn(&str) -> Option<PathBuf> {
        move |program| {
            names
                .contains(&program)
                .then(|| PathBuf::from(format!("/bin/{program}")))
        }
    }

    #[test]
    fn posix_shell_passes_command_after_dash_c() {
        assert_eq!(HostShell::Posix.args("echo hi"), ["-c", "echo hi"]);
    }

    #[test]
    fn powershells_are_non_interactive_without_profile() {
        for shell in [HostShell::Pwsh, HostShell::WindowsPowerShell] {
            assert!(shell.is_powershell());
            assert_eq!(shell.args("Get-ChildItem"), [
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-ChildItem"
            ]);
            assert!(shell.describe().contains("PowerShell"));
        }
        assert_eq!(HostShell::Pwsh.program(), "pwsh");
        assert_eq!(HostShell::WindowsPowerShell.program(), "powershell.exe");
        assert!(!HostShell::Posix.is_powershell());
    }

    #[test]
    fn descriptions_name_the_version_and_its_operators() {
        assert!(HostShell::Pwsh.describe().contains("PowerShell 7"));
        assert!(HostShell::Pwsh.describe().contains("&&"));
        let legacy = HostShell::WindowsPowerShell.describe();
        assert!(legacy.contains("5.1"));
        assert!(legacy.contains("do not exist"));
    }

    #[test]
    fn auto_follows_the_platform() {
        let with_pwsh = HostShell::resolve(ShellPreference::Auto, found(&["pwsh", "sh"]));
        let without = HostShell::resolve(ShellPreference::Auto, found(&["sh"]));
        if cfg!(windows) {
            assert_eq!(with_pwsh, HostShell::Pwsh);
            assert_eq!(without, HostShell::WindowsPowerShell);
        } else {
            assert_eq!(with_pwsh, HostShell::Posix);
            assert_eq!(without, HostShell::Posix);
        }
    }

    #[test]
    fn explicit_preference_wins_when_installed() {
        let all = found(&["sh", "pwsh", "powershell.exe"]);
        assert_eq!(
            HostShell::resolve(ShellPreference::Pwsh, &all),
            HostShell::Pwsh
        );
        assert_eq!(
            HostShell::resolve(ShellPreference::PowerShell, &all),
            HostShell::WindowsPowerShell
        );
        assert_eq!(
            HostShell::resolve(ShellPreference::Sh, &all),
            HostShell::Posix
        );
    }

    #[test]
    fn missing_explicit_shell_falls_back_to_auto() {
        assert_eq!(
            HostShell::resolve(ShellPreference::Pwsh, found(&["sh"])),
            HostShell::resolve(ShellPreference::Auto, found(&["sh"]))
        );
    }

    #[test]
    fn preference_parses_from_config_strings() {
        for (text, expected) in [
            ("auto", ShellPreference::Auto),
            ("sh", ShellPreference::Sh),
            ("pwsh", ShellPreference::Pwsh),
            ("powershell", ShellPreference::PowerShell),
        ] {
            let parsed: ShellPreference = serde_json::from_value(serde_json::json!(text)).unwrap();
            assert_eq!(parsed, expected);
        }
        assert!(serde_json::from_value::<ShellPreference>(serde_json::json!("bash")).is_err());
    }

    #[test]
    fn current_shell_matches_the_build_platform() {
        let current = HostShell::current();
        if cfg!(windows) {
            assert!(current.is_powershell());
        } else {
            assert_eq!(current, HostShell::Posix);
        }
    }

    #[test]
    fn command_string_stays_a_single_argument() {
        let cmd = HostShell::current().std_command("echo 'a b' ; echo c");
        let args: Vec<_> = cmd.get_args().collect();
        assert_eq!(
            args.last().copied(),
            Some(OsStr::new("echo 'a b' ; echo c"))
        );
    }

    #[tokio::test]
    async fn shell_command_runs_on_this_host() {
        let output = shell_command("echo antre-shell-ok").output().await.unwrap();
        assert!(output.status.success());
        assert!(String::from_utf8_lossy(&output.stdout).contains("antre-shell-ok"));
    }
}
