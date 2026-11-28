//! The host shell that runs command strings (agent `exec`, hooks, context
//! commands): `sh -c` on Unix, Windows PowerShell on Windows.
//!
//! Windows has no POSIX shell by default. PowerShell ships with every
//! supported Windows release, understands the common file commands models
//! reach for (`ls`, `cat`, `rm`, `mkdir`), and is what the agent is told it
//! runs (see [`HostShell::describe`]).

use std::ffi::OsStr;

/// Which shell runs command strings on this host.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostShell {
    /// `sh -c <command>`.
    Posix,
    /// `powershell.exe -NoLogo -NoProfile -NonInteractive -Command <command>`.
    PowerShell,
}

impl HostShell {
    /// The shell for the platform Antre was built for.
    #[must_use]
    pub const fn current() -> Self {
        if cfg!(windows) {
            Self::PowerShell
        } else {
            Self::Posix
        }
    }

    /// Executable name, resolved through `PATH`.
    #[must_use]
    pub const fn program(self) -> &'static str {
        match self {
            Self::Posix => "sh",
            Self::PowerShell => "powershell.exe",
        }
    }

    /// Arguments placed before the command string.
    #[must_use]
    pub const fn leading_args(self) -> &'static [&'static str] {
        match self {
            Self::Posix => &["-c"],
            Self::PowerShell => &["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"],
        }
    }

    /// One line for tool descriptions and prompts, so the model writes
    /// commands for the shell that will actually run them.
    #[must_use]
    pub const fn describe(self) -> &'static str {
        match self {
            Self::Posix => "Commands run with `sh -c`.",
            Self::PowerShell => {
                "Commands run in Windows PowerShell (`powershell.exe -Command`): use PowerShell \
                 syntax (`;` between commands, `$env:NAME` for variables), not bash."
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

/// [`HostShell::current`]`.tokio_command(command)`.
#[must_use]
pub fn shell_command(command: &str) -> tokio::process::Command {
    HostShell::current().tokio_command(command)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn posix_shell_passes_command_after_dash_c() {
        assert_eq!(HostShell::Posix.args("echo hi"), ["-c", "echo hi"]);
    }

    #[test]
    fn windows_shell_is_non_interactive_powershell_without_profile() {
        let shell = HostShell::PowerShell;
        assert_eq!(shell.program(), "powershell.exe");
        assert_eq!(shell.args("Get-ChildItem"), [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-ChildItem"
        ]);
        assert!(shell.describe().contains("PowerShell"));
    }

    #[test]
    fn current_shell_matches_the_build_platform() {
        let expected = if cfg!(windows) {
            HostShell::PowerShell
        } else {
            HostShell::Posix
        };
        assert_eq!(HostShell::current(), expected);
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
