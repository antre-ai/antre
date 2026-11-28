//! ACP agents the user adds by their launch command. They run on the
//! generic `acp` transport; sessions remember which one through
//! `external_agent_id`.

use std::{collections::HashMap, path::Path};

use {
    antre_config::schema::CustomAcpAgentConfig,
    serde::Deserialize,
    serde_json::{Value, json},
};

const MAX_ID_LEN: usize = 40;
const MAX_NAME_LEN: usize = 80;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CustomAgentInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub working_dir: Option<String>,
}

impl CustomAgentInput {
    /// The id and config to store, or why the input is rejected.
    pub fn validate(self) -> Result<(String, CustomAcpAgentConfig), String> {
        let name = self.name.trim().to_string();
        if name.is_empty() || name.chars().count() > MAX_NAME_LEN {
            return Err(format!("the name must have 1 to {MAX_NAME_LEN} characters"));
        }
        let command = self.command.trim().to_string();
        if command.is_empty() {
            return Err("the launch command is required".into());
        }
        let id = match self.id.map(|id| id.trim().to_string()) {
            Some(id) if !id.is_empty() => id,
            _ => slugify(&name),
        };
        if !is_valid_id(&id) {
            return Err(format!(
                "the id may only use lowercase letters, digits and dashes, up to {MAX_ID_LEN} characters"
            ));
        }
        Ok((id, CustomAcpAgentConfig {
            name,
            command,
            args: self
                .args
                .into_iter()
                .map(|arg| arg.trim().to_string())
                .filter(|arg| !arg.is_empty())
                .collect(),
            env: self.env,
            working_dir: self
                .working_dir
                .map(|dir| dir.trim().to_string())
                .filter(|dir| !dir.is_empty()),
        }))
    }
}

pub(super) fn slugify(name: &str) -> String {
    let mut slug = String::new();
    for ch in name.chars().flat_map(char::to_lowercase) {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch);
        } else if !slug.ends_with('-') && !slug.is_empty() {
            slug.push('-');
        }
    }
    let slug = slug.trim_end_matches('-');
    let slug: String = slug.chars().take(MAX_ID_LEN).collect();
    if slug.is_empty() {
        "agent".to_string()
    } else {
        slug.trim_end_matches('-').to_string()
    }
}

fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id
            .chars()
            .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
}

/// Whether `command` resolves to a file, on `$PATH` when it has no directory.
pub(super) fn command_exists(command: &str) -> bool {
    let path = Path::new(command);
    if path.components().count() > 1 {
        return path.is_file();
    }
    std::env::var_os("PATH")
        .map(|paths| std::env::split_paths(&paths).any(|dir| dir.join(command).is_file()))
        .unwrap_or(false)
}

/// Entry for `external_agents.list`, alongside the built-in agents.
pub(super) fn custom_agent_info(id: &str, config: &CustomAcpAgentConfig) -> Value {
    json!({
        "kind": "acp",
        "agentId": id,
        "name": config.name,
        "installed": command_exists(&config.command),
        "isAcp": true,
        "custom": true,
        "command": config.command,
        "args": config.args,
        "version": null,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn input(name: &str, command: &str) -> CustomAgentInput {
        CustomAgentInput {
            id: None,
            name: name.into(),
            command: command.into(),
            args: vec![" --acp ".into(), String::new()],
            env: HashMap::new(),
            working_dir: Some("  ".into()),
        }
    }

    #[test]
    fn the_id_comes_from_the_name() {
        let (id, config) = input("My Agent (beta)", "/bin/agent").validate().unwrap();
        assert_eq!(id, "my-agent-beta");
        assert_eq!(config.args, ["--acp"]);
        assert!(config.working_dir.is_none());
    }

    #[test]
    fn names_and_commands_are_required() {
        assert!(input(" ", "agent").validate().is_err());
        assert!(input("Agent", "  ").validate().is_err());
    }

    #[test]
    fn explicit_ids_must_be_slugs() {
        let mut bad = input("Agent", "agent");
        bad.id = Some("../etc".into());
        assert!(bad.validate().is_err());
        let mut good = input("Agent", "agent");
        good.id = Some("agent-2".into());
        assert_eq!(good.validate().unwrap().0, "agent-2");
    }

    #[test]
    fn slugs_never_end_empty() {
        assert_eq!(slugify("¿¿"), "agent");
        assert_eq!(slugify("a".repeat(60).as_str()).len(), MAX_ID_LEN);
    }

    #[test]
    fn commands_are_found_on_the_path_or_by_location() {
        assert!(command_exists("/bin/sh"));
        assert!(command_exists("sh"));
        assert!(!command_exists("/nonexistent/antre-agent"));
    }

    #[test]
    fn list_entries_mark_custom_agents() {
        let (id, config) = input("Mock", "/bin/sh").validate().unwrap();
        let info = custom_agent_info(&id, &config);
        assert_eq!(info["kind"], "acp");
        assert_eq!(info["agentId"], "mock");
        assert_eq!(info["custom"], true);
        assert_eq!(info["installed"], true);
    }
}
