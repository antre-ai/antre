//! The JSON files credentials lived in, read leniently.

use std::{
    collections::BTreeMap,
    io::Write,
    path::{Path, PathBuf},
};

use {
    antre_oauth::{OAuthTokens, TokenKey},
    secrecy::SecretString,
    serde::Deserialize,
    serde_json::{Map, Value},
};

use crate::{
    error::{Error, Result},
    sources::is_provider_id,
};

pub(crate) const KEYS_FILE: &str = "provider_keys.json";
pub(crate) const LOGINS_FILE: &str = "oauth_tokens.json";
const BACKUP_SUFFIX: &str = "pre-accounts.bak";
/// Namespace of the short-lived token Copilot exchanges its login for.
const COPILOT_API_NAMESPACE: &str = "github-copilot-api";

/// Whether an entry of these files is an LLM provider's. Voice and phone
/// services and MCP servers keep theirs there.
#[must_use]
pub fn is_llm_provider_entry(name: &str) -> bool {
    !(name.starts_with("voice-") || name.starts_with("phone_") || name.starts_with("mcp:"))
}

/// An entry whose name cannot be a provider id stays in the file.
fn is_importable(name: &str) -> bool {
    is_llm_provider_entry(name) && is_provider_id(TokenKey::parse(name).provider())
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct FileAccount {
    pub id: String,
    pub label: Option<String>,
    #[serde(alias = "api_key")]
    pub api_key: Option<String>,
    #[serde(alias = "base_url")]
    pub base_url: Option<String>,
    pub oauth: bool,
    pub login: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct FileProvider {
    #[serde(alias = "api_key")]
    pub api_key: Option<String>,
    #[serde(alias = "base_url")]
    pub base_url: Option<String>,
    #[serde(alias = "model")]
    models: Value,
    #[serde(alias = "display_name")]
    pub display_name: Option<String>,
    pub accounts: Vec<FileAccount>,
}

impl FileProvider {
    pub fn models(&self) -> Vec<String> {
        match &self.models {
            Value::String(model) => vec![model.clone()],
            Value::Array(models) => models
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
            _ => Vec::new(),
        }
    }
}

/// The LLM entries of both files of one directory.
#[derive(Default)]
pub(crate) struct Files {
    pub providers: BTreeMap<String, FileProvider>,
    pub logins: Vec<(TokenKey, OAuthTokens)>,
}

/// One file as a JSON object; `None` when it does not exist.
fn read_object(path: &Path) -> Result<Option<Map<String, Value>>> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(source) => return Err(io_error("read", path, source)),
    };
    if text.trim().is_empty() {
        return Ok(None);
    }
    serde_json::from_str(&text).map(Some).map_err(|error| {
        // serde_json's message can quote the text, which holds keys.
        Error::Invalid(format!(
            "{} is not valid JSON (line {}); it was left as it is",
            path.display(),
            error.line()
        ))
    })
}

fn io_error(verb: &str, path: &Path, source: std::io::Error) -> Error {
    Error::Io {
        context: format!("cannot {verb} {}", path.display()),
        source,
    }
}

pub(crate) fn read_files(dir: &Path) -> Result<Files> {
    let mut files = Files::default();
    let keys = dir.join(KEYS_FILE);
    for (name, value) in read_object(&keys)?.unwrap_or_default() {
        if !is_importable(&name) {
            continue;
        }
        let provider = match value {
            Value::String(key) => FileProvider {
                api_key: Some(key),
                ..FileProvider::default()
            },
            value => serde_json::from_value(value).map_err(|_| unreadable(&keys, &name))?,
        };
        files.providers.insert(name, provider);
    }
    let logins = dir.join(LOGINS_FILE);
    for (name, value) in read_object(&logins)?.unwrap_or_default() {
        let key = TokenKey::parse(&name);
        if !is_importable(&name) || key.provider() == COPILOT_API_NAMESPACE {
            continue;
        }
        let tokens = serde_json::from_value(value).map_err(|_| unreadable(&logins, &name))?;
        files.logins.push((key, tokens));
    }
    files.logins.sort_by_key(|(key, _)| !key.is_default());
    Ok(files)
}

fn unreadable(path: &Path, name: &str) -> Error {
    Error::Invalid(format!(
        "entry {name} of {} is not readable; the file was left as it is",
        path.display()
    ))
}

impl Files {
    pub fn is_empty(&self) -> bool {
        self.providers.is_empty() && self.logins.is_empty()
    }
}

/// A key as given, or nothing when blank.
pub(crate) fn written_key(key: Option<&String>) -> Option<SecretString> {
    key.map(|key| key.trim())
        .filter(|key| !key.is_empty())
        .map(|key| SecretString::from(key.to_string()))
}

/// Copy `path` next to itself, readable by the owner only and on disk
/// before anything else happens. Never replaces an earlier backup.
pub(crate) fn back_up(path: &Path) -> Result<Option<PathBuf>> {
    let content = match std::fs::read(path) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(source) => return Err(io_error("read", path, source)),
    };
    let mut number = 1_u32;
    loop {
        let suffix = if number == 1 {
            BACKUP_SUFFIX.to_string()
        } else {
            format!("{BACKUP_SUFFIX}.{number}")
        };
        let mut name = path.as_os_str().to_owned();
        name.push(".");
        name.push(suffix);
        let backup = PathBuf::from(name);
        if std::fs::read(&backup).is_ok_and(|existing| existing == content) {
            return Ok(Some(backup));
        }
        match private_file().create_new(true).open(&backup) {
            Ok(mut file) => {
                file.write_all(&content)
                    .and_then(|()| file.sync_all())
                    .map_err(|source| io_error("write", &backup, source))?;
                return Ok(Some(backup));
            },
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => number += 1,
            Err(source) => return Err(io_error("create", &backup, source)),
        }
    }
}

fn private_file() -> std::fs::OpenOptions {
    let mut options = std::fs::OpenOptions::new();
    options.write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
}

/// Rewrite both files with only the entries other parts of Antre use, and
/// delete the encrypted copy nothing reads.
pub(crate) fn drop_llm_entries(dir: &Path) -> Result<()> {
    for name in [KEYS_FILE, LOGINS_FILE] {
        let path = dir.join(name);
        let Some(entries) = read_object(&path)? else {
            continue;
        };
        let before = entries.len();
        let kept: Map<String, Value> = entries
            .into_iter()
            .filter(|(entry, _)| !is_importable(entry))
            .collect();
        if kept.len() == before {
            continue;
        }
        if kept.is_empty() {
            std::fs::remove_file(&path).map_err(|source| io_error("delete", &path, source))?;
            continue;
        }
        let temporary = dir.join(format!("{name}.tmp"));
        let _ = std::fs::remove_file(&temporary);
        let text = serde_json::to_vec_pretty(&kept)?;
        private_file()
            .create_new(true)
            .open(&temporary)
            .and_then(|mut file| {
                file.write_all(&text)?;
                file.sync_all()
            })
            .and_then(|()| std::fs::rename(&temporary, &path))
            .map_err(|source| io_error("write", &path, source))?;
    }
    let stale = dir.join(format!("{KEYS_FILE}.enc"));
    match std::fs::remove_file(&stale) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(io_error("delete", &stale, error))
        },
        _ => Ok(()),
    }
}
