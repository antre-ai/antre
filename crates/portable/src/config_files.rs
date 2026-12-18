//! The configuration files of an archive that hold credentials.

use std::{io::Write, path::Path};

use {
    antre_accounts::is_llm_provider_entry,
    serde_json::{Map, Value},
};

pub(crate) const KEYS_FILE: &str = "provider_keys.json";
pub(crate) const LOGINS_FILE: &str = "oauth_tokens.json";

pub(crate) fn is_credentials_file(name: &str) -> bool {
    name == KEYS_FILE || name == LOGINS_FILE
}

/// Write a file only its owner can read, whatever was there before.
pub(crate) fn write_private(path: &Path, content: &[u8]) -> anyhow::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| anyhow::anyhow!("{} has no directory", path.display()))?;
    std::fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(content)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

pub(crate) fn read_optional(path: &Path) -> anyhow::Result<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(anyhow::anyhow!("cannot read {}: {error}", path.display())),
    }
}

/// The entries of a credentials file; none when it does not exist.
pub(crate) fn read_entries(path: &Path) -> anyhow::Result<Map<String, Value>> {
    match read_optional(path)? {
        Some(text) if !text.trim().is_empty() => serde_json::from_str(&text)
            .map_err(|error| anyhow::anyhow!("{} line {}", path.display(), error.line())),
        _ => Ok(Map::new()),
    }
}

/// The LLM logins of an instance that has not moved them to its database
/// yet. The ones of MCP servers are not exported.
pub(crate) fn llm_logins(path: &Path) -> anyhow::Result<Option<String>> {
    let logins: Map<String, Value> = read_entries(path)?
        .into_iter()
        .filter(|(name, _)| is_llm_provider_entry(name))
        .collect();
    if logins.is_empty() {
        return Ok(None);
    }
    Ok(Some(serde_json::to_string_pretty(&logins)?))
}

/// `incoming`'s entries added to `existing`'s; `None` when nothing changes.
pub(crate) fn merge_entries(
    existing: Option<&str>,
    incoming: &str,
    overwrite: bool,
) -> anyhow::Result<Option<String>> {
    // The messages of serde_json can quote the text, which holds keys.
    let read = |text: &str, which: &str| -> anyhow::Result<Map<String, Value>> {
        if text.trim().is_empty() {
            return Ok(Map::new());
        }
        serde_json::from_str(text).map_err(|error| {
            anyhow::anyhow!(
                "the credentials file {which} is not valid JSON (line {})",
                error.line()
            )
        })
    };
    let before = read(existing.unwrap_or_default(), "of this instance")?;
    let mut merged = before.clone();
    for (name, value) in read(incoming, "in the archive")? {
        if overwrite || !merged.contains_key(&name) {
            merged.insert(name, value);
        }
    }
    if merged == before {
        return Ok(None);
    }
    Ok(Some(serde_json::to_string_pretty(&merged)?))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn credential_files_are_merged_entry_by_entry() {
        let here = r#"{"voice-openai":{"apiKey":"a"},"zai":{"apiKey":"b"}}"#;
        let archive = r#"{"zai":{"apiKey":"c"},"groq":{"apiKey":"d"}}"#;
        let parse =
            |text: Option<String>| -> Value { serde_json::from_str(&text.unwrap()).unwrap() };

        let kept = parse(merge_entries(Some(here), archive, false).unwrap());
        assert_eq!(kept["zai"]["apiKey"], "b");
        assert_eq!(kept["groq"]["apiKey"], "d");

        let replaced = parse(merge_entries(Some(here), archive, true).unwrap());
        assert_eq!(replaced["zai"]["apiKey"], "c");
        assert_eq!(replaced["voice-openai"]["apiKey"], "a");

        assert!(merge_entries(Some(here), here, true).unwrap().is_none());
        let error = merge_entries(None, "{\"zai\": sk-secret", false).unwrap_err();
        assert!(!error.to_string().contains("sk-secret"));
    }

    #[test]
    fn logins_of_mcp_servers_stay_behind() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LOGINS_FILE);
        assert!(llm_logins(&path).unwrap().is_none());
        std::fs::write(&path, r#"{"mcp:linear":{},"openai-codex":{}}"#).unwrap();
        let text = llm_logins(&path).unwrap().unwrap();
        assert!(text.contains("openai-codex"));
        assert!(!text.contains("linear"));
    }
}
