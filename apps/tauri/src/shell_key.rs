//! The shell's own API key for a daemon on this machine.
//!
//! The shell listens to the daemon's events with a key scoped to reading and
//! approvals, never admin. It mints the key with `antre auth create-api-key`,
//! which writes to the daemon's database directly: the shell runs as the user
//! who owns that database, so this needs no password and grants nothing the
//! user could not already do.

use std::{
    ffi::OsString,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};

use {
    anyhow::Context,
    secrecy::{ExposeSecret, SecretString},
    tokio::process::Command,
};

use crate::sidecar::IsolatedDirs;

/// Shown in Settings › Authentication, so the user knows what it is for.
pub const LABEL: &str = "Antre desktop notifications";
/// Events (`operator.read`) and exec approvals (`operator.approvals`).
pub const SCOPES: &str = "operator.read,operator.approvals";
const MINT_TIMEOUT: Duration = Duration::from_secs(30);

/// Where the key for one daemon is kept: a file only the user can read, in
/// the shell's data directory. The user's own daemon and the isolated one
/// have separate databases, hence separate keys.
#[derive(Debug, Clone)]
pub struct KeyFile {
    path: PathBuf,
}

impl KeyFile {
    #[must_use]
    pub fn new(app_data: &Path, isolated: bool) -> Self {
        let name = if isolated {
            "isolated.key"
        } else {
            "local.key"
        };
        Self {
            path: app_data.join("event-keys").join(name),
        }
    }

    #[must_use]
    pub fn load(&self) -> Option<SecretString> {
        let text = std::fs::read_to_string(&self.path).ok()?;
        let key = text.trim();
        (!key.is_empty()).then(|| SecretString::from(key.to_owned()))
    }

    pub fn save(&self, key: &SecretString) -> std::io::Result<()> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let temp = self.path.with_extension("tmp");
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp)?;
        file.write_all(key.expose_secret().as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&temp, &self.path)
    }
}

/// Arguments for `antre` to mint the key, on the isolated directories when
/// the daemon uses them.
#[must_use]
pub fn mint_args(dirs: Option<&IsolatedDirs>) -> Vec<OsString> {
    let mut args: Vec<OsString> = Vec::new();
    if let Some(dirs) = dirs {
        args.extend([
            "--config-dir".into(),
            dirs.config.clone().into_os_string(),
            "--data-dir".into(),
            dirs.data.clone().into_os_string(),
        ]);
    }
    args.extend(
        [
            "auth",
            "create-api-key",
            "--label",
            LABEL,
            "--scopes",
            SCOPES,
        ]
        .map(OsString::from),
    );
    args
}

/// The key in the output of `antre auth create-api-key`: the line that is
/// only a `mk_` token.
#[must_use]
pub fn parse_key(stdout: &str) -> Option<SecretString> {
    stdout
        .lines()
        .map(str::trim)
        .find(|line| {
            line.len() > 3 && line.starts_with("mk_") && !line.contains(char::is_whitespace)
        })
        .map(|line| SecretString::from(line.to_owned()))
}

/// Run `binary` to mint a key.
pub async fn mint(binary: &Path, dirs: Option<&IsolatedDirs>) -> anyhow::Result<SecretString> {
    let mut command = Command::new(binary);
    command.args(mint_args(dirs)).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(crate::sidecar::CREATE_NO_WINDOW);
    let output = tokio::time::timeout(MINT_TIMEOUT, command.output())
        .await
        .context("`antre auth create-api-key` timed out")?
        .with_context(|| format!("running {}", binary.display()))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        anyhow::bail!(
            "`antre auth create-api-key` failed ({}): {}",
            output.status,
            stderr.trim()
        );
    }
    parse_key(&String::from_utf8_lossy(&output.stdout))
        .context("`antre auth create-api-key` printed no key")
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_key_in_the_cli_output() {
        let stdout = "API key created successfully!\n\n  ID:     4\n  Label:  Antre desktop \
                      notifications\n  Scopes: operator.read, operator.approvals\n\nKey (save \
                      this now, it won't be shown again):\n\n  mk_abc123\n\n";
        assert_eq!(parse_key(stdout).unwrap().expose_secret(), "mk_abc123");
        assert!(parse_key("no key here\nmk_ with space\nmk_").is_none());
    }

    #[test]
    fn mint_args_target_the_isolated_dirs() {
        let plain = mint_args(None);
        assert_eq!(plain[0], "auth");
        assert!(plain.contains(&OsString::from(SCOPES)));
        assert!(!SCOPES.contains("admin") && !SCOPES.contains("write"));
        let dirs = IsolatedDirs {
            config: "/c".into(),
            data: "/d".into(),
        };
        let isolated = mint_args(Some(&dirs));
        assert_eq!(&isolated[..4], ["--config-dir", "/c", "--data-dir", "/d"]);
        assert_eq!(isolated[4], "auth");
    }

    #[test]
    fn key_files_round_trip_privately() {
        let dir = tempfile::tempdir().unwrap();
        let local = KeyFile::new(dir.path(), false);
        let isolated = KeyFile::new(dir.path(), true);
        assert!(local.load().is_none());
        local.save(&SecretString::from("mk_one")).unwrap();
        local.save(&SecretString::from("mk_two\n")).unwrap();
        assert_eq!(local.load().unwrap().expose_secret(), "mk_two");
        assert!(isolated.load().is_none());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&local.path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn mints_with_the_binary() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("antre");
        std::fs::write(
            &fake,
            "#!/bin/sh\n[ \"$1\" = auth ] && [ \"$6\" = operator.read,operator.approvals ] || \
             exit 3\nprintf 'Key:\\n\\n  mk_fake\\n'\n",
        )
        .unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(mint(&fake, None).await.unwrap().expose_secret(), "mk_fake");

        let failing = dir.path().join("broken");
        std::fs::write(&failing, "#!/bin/sh\necho nope >&2\nexit 1\n").unwrap();
        std::fs::set_permissions(&failing, std::fs::Permissions::from_mode(0o755)).unwrap();
        let error = mint(&failing, None).await.unwrap_err();
        assert!(format!("{error:#}").contains("nope"));
    }
}
