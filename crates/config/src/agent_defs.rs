//! Markdown-based agent definitions with TOML frontmatter.
//!
//! Scans `~/.antre/agents/` and `.antre/agents/` for `.md` files,
//! parsing the frontmatter into [`AgentPreset`] fields and using the
//! body as `system_prompt_suffix`.
//!
//! # Format
//!
//! ```markdown
//! +++
//! name = "code-reviewer"
//! tools = "Read, Grep, Glob"
//! model = "sonnet"
//! +++
//! System prompt body here...
//! ```
//!
//! YAML frontmatter between `---` lines is the deprecated older format. It
//! still loads; user-global files are rewritten to TOML once.

use std::{collections::HashMap, path::Path};

use tracing::{debug, warn};

use crate::schema::{
    AgentIdentity, AgentPreset, McpServerId, PresetMcpPolicy, PresetSandboxMode, PresetToolPolicy,
    is_default_agent_preset,
};

/// Frontmatter fields.
#[derive(Debug, Default, serde::Deserialize)]
#[serde(default)]
struct AgentFrontmatter {
    name: Option<String>,
    display_name: Option<String>,
    description: Option<String>,
    tools: Option<String>,
    deny_tools: Option<String>,
    model: Option<String>,
    account: Option<String>,
    emoji: Option<String>,
    theme: Option<String>,
    delegate_only: bool,
    max_iterations: Option<u64>,
    timeout_secs: Option<u64>,
    reasoning_effort: Option<String>,
    mcp_allow_servers: Option<String>,
    mcp_deny_servers: Option<String>,
    sandbox_mode: Option<String>,
    skills_allow: Option<String>,
    skills_deny: Option<String>,
    compaction_model: Option<String>,
    compaction_account: Option<String>,
    compaction_instructions: Option<String>,
}

#[derive(Debug, Default, serde::Serialize)]
struct AgentFrontmatterOut {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tools: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    deny_tools: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    emoji: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    theme: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    delegate_only: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_iterations: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    timeout_secs: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_allow_servers: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_deny_servers: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sandbox_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skills_allow: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skills_deny: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    compaction_model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    compaction_account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    compaction_instructions: Option<String>,
}

/// Parse a markdown agent definition file into a preset name and config.
///
/// Returns `(preset_name, AgentPreset)` or an error if parsing fails.
pub fn parse_agent_md(content: &str) -> anyhow::Result<(String, AgentPreset)> {
    parse_agent_md_with_format(content).map(|(name, preset, _)| (name, preset))
}

/// Frontmatter syntax of an agent definition.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrontmatterFormat {
    /// `+++` delimiters, TOML.
    Toml,
    /// `---` delimiters, YAML. Deprecated.
    Yaml,
}

impl FrontmatterFormat {
    fn delimiter(self) -> &'static str {
        match self {
            Self::Toml => "+++",
            Self::Yaml => "---",
        }
    }
}

/// [`parse_agent_md`], also returning the frontmatter syntax.
pub fn parse_agent_md_with_format(
    content: &str,
) -> anyhow::Result<(String, AgentPreset, FrontmatterFormat)> {
    let (format, frontmatter_str, body) = split_frontmatter(content)?;
    let fm: AgentFrontmatter = match format {
        FrontmatterFormat::Toml => toml::from_str(&frontmatter_str)?,
        FrontmatterFormat::Yaml => serde_yaml::from_str(&frontmatter_str)?,
    };

    let name = fm
        .name
        .ok_or_else(|| anyhow::anyhow!("agent definition missing required 'name' field"))?;

    let allow = fm.tools.map(csv_list).unwrap_or_default();

    let deny = fm.deny_tools.map(csv_list).unwrap_or_default();

    let body_trimmed = body.trim();
    let system_prompt_suffix = if body_trimmed.is_empty() {
        None
    } else {
        Some(body_trimmed.to_string())
    };

    let preset = AgentPreset {
        identity: AgentIdentity {
            name: Some(fm.display_name.unwrap_or_else(|| name.clone())),
            emoji: fm.emoji,
            theme: fm.theme,
        },
        description: fm.description,
        model: fm.model,
        tools: PresetToolPolicy { allow, deny },
        system_prompt_suffix,
        delegate_only: fm.delegate_only,
        max_iterations: fm.max_iterations,
        timeout_secs: fm.timeout_secs,
        reasoning_effort: fm
            .reasoning_effort
            .as_deref()
            .map(|value| value.try_into().map_err(anyhow::Error::msg))
            .transpose()?,
        mcp: parse_mcp_policy(fm.mcp_allow_servers, fm.mcp_deny_servers)?,
        sandbox: crate::schema::PresetSandboxPolicy {
            mode: fm
                .sandbox_mode
                .as_deref()
                .map(|value| value.try_into().map_err(anyhow::Error::msg))
                .transpose()?,
        },
        skills: crate::schema::PresetSkillPolicy {
            allow: fm.skills_allow.map(csv_list),
            deny: fm.skills_deny.map(csv_list),
        },
        compaction_model: fm.compaction_model,
        account: fm.account,
        compaction_account: fm.compaction_account,
        compaction_instructions: fm.compaction_instructions,
        ..Default::default()
    };

    Ok((name, preset, format))
}

/// Render a markdown sidecar file for an agent preset.
pub fn render_agent_md(name: &str, preset: &AgentPreset) -> anyhow::Result<String> {
    let display_name = preset.identity.name.clone().filter(|value| value != name);
    let (mcp_allow_servers, mcp_deny_servers) = match &preset.mcp {
        PresetMcpPolicy::All => (None, None),
        PresetMcpPolicy::Allow(servers) => (Some(join_mcp_servers(servers)), None),
        PresetMcpPolicy::Deny(servers) => (None, Some(join_mcp_servers(servers))),
    };
    let fm = AgentFrontmatterOut {
        name: name.to_string(),
        display_name,
        description: preset.description.clone(),
        tools: non_empty_join(&preset.tools.allow),
        deny_tools: non_empty_join(&preset.tools.deny),
        model: preset.model.clone(),
        emoji: preset.identity.emoji.clone(),
        theme: preset.identity.theme.clone(),
        delegate_only: preset.delegate_only,
        max_iterations: preset.max_iterations,
        timeout_secs: preset.timeout_secs,
        reasoning_effort: preset
            .reasoning_effort
            .map(|effort| effort.as_str().to_string()),
        mcp_allow_servers,
        mcp_deny_servers,
        sandbox_mode: preset.sandbox.mode.map(|mode| match mode {
            PresetSandboxMode::Off => "off".to_string(),
            PresetSandboxMode::All => "all".to_string(),
            PresetSandboxMode::NonMain => "non-main".to_string(),
        }),
        skills_allow: preset.skills.allow.as_ref().map(|values| values.join(", ")),
        skills_deny: preset
            .skills
            .deny
            .as_ref()
            .and_then(|values| non_empty_join(values)),
        compaction_model: preset.compaction_model.clone(),
        account: preset.account.clone(),
        compaction_account: preset.compaction_account.clone(),
        compaction_instructions: preset.compaction_instructions.clone(),
    };
    let frontmatter = toml::to_string(&fm)?;
    let body = preset.system_prompt_suffix.as_deref().unwrap_or_default();
    Ok(format!("+++\n{frontmatter}+++\n{body}\n"))
}

/// Write a user-global markdown agent definition under `data_dir()/agents`.
pub fn write_user_agent_def(
    name: &str,
    preset: &AgentPreset,
) -> anyhow::Result<std::path::PathBuf> {
    let dir = crate::loader::data_dir().join("agents");
    std::fs::create_dir_all(&dir)?;
    let path = dir.join(format!("{name}.md"));
    crate::human_file::write_atomic(&path, &render_agent_md(name, preset)?)?;
    Ok(path)
}

/// Delete a user-global markdown agent definition if it exists.
pub fn delete_user_agent_def(name: &str) -> anyhow::Result<bool> {
    let path = crate::loader::data_dir()
        .join("agents")
        .join(format!("{name}.md"));
    if !path.exists() {
        return Ok(false);
    }
    std::fs::remove_file(path)?;
    Ok(true)
}

fn csv_list(value: String) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .collect()
}

fn non_empty_join(values: &[String]) -> Option<String> {
    if values.is_empty() {
        None
    } else {
        Some(values.join(", "))
    }
}

fn join_mcp_servers(values: &[McpServerId]) -> String {
    values
        .iter()
        .map(McpServerId::as_str)
        .collect::<Vec<_>>()
        .join(", ")
}

fn parse_mcp_policy(
    allow: Option<String>,
    deny: Option<String>,
) -> anyhow::Result<PresetMcpPolicy> {
    match (allow, deny) {
        (None, None) => Ok(PresetMcpPolicy::All),
        (Some(value), None) => Ok(PresetMcpPolicy::Allow(
            csv_list(value).into_iter().map(McpServerId::from).collect(),
        )),
        (None, Some(value)) => Ok(PresetMcpPolicy::Deny(
            csv_list(value).into_iter().map(McpServerId::from).collect(),
        )),
        (Some(_), Some(_)) => {
            anyhow::bail!("mcp_allow_servers and mcp_deny_servers are mutually exclusive")
        },
    }
}

fn is_false(value: &bool) -> bool {
    !*value
}

/// Split the frontmatter (between `+++` or `---` lines) from the body.
fn split_frontmatter(content: &str) -> anyhow::Result<(FrontmatterFormat, String, String)> {
    let trimmed = content.trim_start();
    let format = [FrontmatterFormat::Toml, FrontmatterFormat::Yaml]
        .into_iter()
        .find(|format| trimmed.starts_with(format.delimiter()))
        .ok_or_else(|| {
            anyhow::anyhow!("agent definition must start with a '+++' frontmatter delimiter")
        })?;
    let delimiter = format.delimiter();

    let after_open = &trimmed[delimiter.len()..];
    let closing = format!("\n{delimiter}");
    let close_pos = after_open
        .find(&closing)
        .ok_or_else(|| anyhow::anyhow!("missing closing '{delimiter}' frontmatter delimiter"))?;

    let frontmatter = after_open[..close_pos].to_string();
    let body = after_open[close_pos + closing.len()..].to_string();
    Ok((format, frontmatter, body))
}

/// What to do with a definition still written in YAML.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LegacyYaml {
    /// Rewrite it as TOML, keeping the original as `<file>.md.bak`.
    Rewrite,
    /// Leave it alone (project files belong to the repository).
    Warn,
}

/// Discover agent definition files from standard directories.
///
/// Lowest priority first: `~/.claude/agents/`, `~/.antre/agents/`, the
/// `.claude/agents/` directories from the filesystem root down to the working
/// directory, then `.antre/agents/`. A later definition replaces an earlier one
/// with the same name.
pub fn discover_agent_defs() -> HashMap<String, AgentPreset> {
    let mut defs = HashMap::new();
    let home = crate::loader::home_dir();
    let cwd = std::env::current_dir().unwrap_or_default();
    let claude_dirs = crate::claude_agents::claude_agent_dirs(home.as_deref(), &cwd);
    let (user_claude, project_claude) = claude_dirs.split_at(usize::from(home.is_some()));

    defs.extend(crate::claude_agents::load_claude_agents(user_claude));
    let user_dir = crate::loader::data_dir().join("agents");
    load_defs_from_dir(&user_dir, &mut defs, LegacyYaml::Rewrite);

    defs.extend(crate::claude_agents::load_claude_agents(project_claude));
    let project_dir = std::path::PathBuf::from(".antre").join("agents");
    load_defs_from_dir(&project_dir, &mut defs, LegacyYaml::Warn);

    defs
}

/// Merge discovered agent definitions into the config's preset map.
///
/// TOML presets take precedence. Markdown defs replace built-in presets but
/// are only inserted over user presets when the name does not already exist.
pub fn merge_agent_defs(
    presets: &mut HashMap<String, AgentPreset>,
    defs: HashMap<String, AgentPreset>,
) {
    for (name, preset) in defs {
        let should_insert = presets
            .get(&name)
            .is_none_or(|existing| is_default_agent_preset(&name, existing));
        if should_insert {
            presets.insert(name, preset);
        }
    }
}

fn load_defs_from_dir(dir: &Path, defs: &mut HashMap<String, AgentPreset>, legacy: LegacyYaml) {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return, // Directory doesn't exist — that's fine.
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().is_none_or(|ext| ext != "md") {
            continue;
        }
        let content = match std::fs::read_to_string(&path) {
            Ok(content) => content,
            Err(e) => {
                warn!(path = %path.display(), error = %e, "failed to read agent definition");
                continue;
            },
        };
        match parse_agent_md_with_format(&content) {
            Ok((name, preset, format)) => {
                debug!(name = %name, path = %path.display(), "loaded agent definition");
                if format == FrontmatterFormat::Yaml {
                    upgrade_yaml_definition(&path, &content, &name, &preset, legacy);
                }
                defs.insert(name, preset);
            },
            Err(e) => {
                warn!(path = %path.display(), error = %e, "failed to parse agent definition");
            },
        }
    }
}

fn upgrade_yaml_definition(
    path: &Path,
    original: &str,
    name: &str,
    preset: &AgentPreset,
    legacy: LegacyYaml,
) {
    if legacy == LegacyYaml::Warn {
        warn!(
            path = %path.display(),
            "YAML frontmatter in agent definitions is deprecated: use TOML between '+++' lines"
        );
        return;
    }
    let result = render_agent_md(name, preset).and_then(|rendered| {
        std::fs::write(crate::human_file::backup_path(path), original)?;
        crate::human_file::write_atomic(path, &rendered)?;
        Ok(())
    });
    match result {
        Ok(()) => warn!(
            path = %path.display(),
            "YAML frontmatter in agent definitions is deprecated: converted to TOML"
        ),
        Err(error) => warn!(
            path = %path.display(),
            %error,
            "deprecated YAML agent definition still in use: converting it to TOML failed"
        ),
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_agent_def_with_frontmatter() {
        let content = r#"---
name: reviewer
tools: Read, Grep
model: sonnet
---
You are a code reviewer. Focus on correctness.
"#;

        let (name, preset) = parse_agent_md(content).unwrap();
        assert_eq!(name, "reviewer");
        assert_eq!(preset.model, Some("sonnet".into()));
        assert_eq!(preset.tools.allow, vec!["Read", "Grep"]);
        assert_eq!(
            preset.system_prompt_suffix.as_deref(),
            Some("You are a code reviewer. Focus on correctness.")
        );
    }

    #[test]
    fn test_parse_full_frontmatter() {
        let content = r#"---
name: scout
tools: Read, Grep, Glob
deny_tools: exec
model: haiku
emoji: 🦉
theme: focused and efficient
delegate_only: false
max_iterations: 20
timeout_secs: 60
---
Search thoroughly.
"#;

        let (name, preset) = parse_agent_md(content).unwrap();
        assert_eq!(name, "scout");
        assert_eq!(preset.tools.allow, vec!["Read", "Grep", "Glob"]);
        assert_eq!(preset.tools.deny, vec!["exec"]);
        assert_eq!(preset.identity.emoji.as_deref(), Some("🦉"));
        assert_eq!(
            preset.identity.theme.as_deref(),
            Some("focused and efficient")
        );
        assert!(!preset.delegate_only);
        assert_eq!(preset.max_iterations, Some(20));
        assert_eq!(preset.timeout_secs, Some(60));
    }

    #[test]
    fn compaction_fields_parse_and_render() {
        let content = "---\nname: scout\ncompaction_model: haiku\ncompaction_instructions: Keep file paths\n---\nBody";
        let (name, preset) = parse_agent_md(content).unwrap();
        assert_eq!(preset.compaction_model.as_deref(), Some("haiku"));
        assert_eq!(
            preset.compaction_instructions.as_deref(),
            Some("Keep file paths")
        );
        let rendered = render_agent_md(&name, &preset).unwrap();
        assert!(
            rendered.contains("compaction_model = \"haiku\""),
            "{rendered}"
        );
        assert!(rendered.contains("compaction_instructions = \"Keep file paths\""));
    }

    #[test]
    fn test_body_becomes_system_prompt_suffix() {
        let content = "---\nname: test\n---\nThis is the system prompt.";
        let (_, preset) = parse_agent_md(content).unwrap();
        assert_eq!(
            preset.system_prompt_suffix.as_deref(),
            Some("This is the system prompt.")
        );
    }

    #[test]
    fn test_empty_body() {
        let content = "---\nname: minimal\n---\n";
        let (_, preset) = parse_agent_md(content).unwrap();
        assert!(preset.system_prompt_suffix.is_none());
    }

    #[test]
    fn test_missing_delimiters_error() {
        let content = "name: test\nno delimiters here";
        let result = parse_agent_md(content);
        assert!(result.is_err());
        assert!(
            result
                .unwrap_err()
                .to_string()
                .contains("must start with a '+++'")
        );
    }

    #[test]
    fn test_missing_closing_delimiter() {
        let content = "---\nname: test\nno closing";
        let result = parse_agent_md(content);
        assert!(result.is_err());
        assert!(
            result
                .unwrap_err()
                .to_string()
                .contains("missing closing '---'")
        );
    }

    #[test]
    fn test_missing_name_error() {
        let content = "---\ntools: Read\n---\nbody";
        let result = parse_agent_md(content);
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("missing required"));
    }

    #[test]
    fn test_discover_from_directory() {
        let dir = tempfile::tempdir().unwrap();
        let agents_dir = dir.path().join("agents");
        std::fs::create_dir_all(&agents_dir).unwrap();

        std::fs::write(
            agents_dir.join("reviewer.md"),
            "---\nname: reviewer\n---\nReview code.",
        )
        .unwrap();
        std::fs::write(
            agents_dir.join("scout.md"),
            "+++\nname = \"scout\"\ntools = \"Read\"\n+++\nSearch.",
        )
        .unwrap();
        // Non-md file should be ignored.
        std::fs::write(agents_dir.join("notes.txt"), "not an agent").unwrap();

        let mut defs = HashMap::new();
        load_defs_from_dir(&agents_dir, &mut defs, LegacyYaml::Rewrite);

        assert_eq!(defs.len(), 2);
        assert!(defs.contains_key("reviewer"));
        assert_eq!(defs["scout"].tools.allow, vec!["Read"]);

        // The YAML file was rewritten as TOML, the original kept as a backup.
        let rewritten = std::fs::read_to_string(agents_dir.join("reviewer.md")).unwrap();
        assert!(rewritten.starts_with("+++\n"), "{rewritten}");
        assert!(rewritten.contains("name = \"reviewer\""), "{rewritten}");
        assert_eq!(
            std::fs::read_to_string(agents_dir.join("reviewer.md.bak")).unwrap(),
            "---\nname: reviewer\n---\nReview code."
        );
        let (_, preset, format) = parse_agent_md_with_format(&rewritten).unwrap();
        assert_eq!(format, FrontmatterFormat::Toml);
        assert_eq!(preset.system_prompt_suffix.as_deref(), Some("Review code."));

        // A second pass finds nothing left to convert.
        let mut again = HashMap::new();
        load_defs_from_dir(&agents_dir, &mut again, LegacyYaml::Rewrite);
        assert_eq!(again.len(), 2);
    }

    #[test]
    fn test_project_yaml_definitions_are_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("reviewer.md");
        let original = "---\nname: reviewer\n---\nReview code.";
        std::fs::write(&path, original).unwrap();
        let mut defs = HashMap::new();
        load_defs_from_dir(dir.path(), &mut defs, LegacyYaml::Warn);
        assert!(defs.contains_key("reviewer"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        assert!(!dir.path().join("reviewer.md.bak").exists());
    }

    #[test]
    fn test_parse_toml_frontmatter() {
        let content = "+++\nname = \"scout\"\ntools = \"Read, Grep\"\ndelegate_only = true\nmax_iterations = 5\n+++\nSearch.\n";
        let (name, preset, format) = parse_agent_md_with_format(content).unwrap();
        assert_eq!(name, "scout");
        assert_eq!(format, FrontmatterFormat::Toml);
        assert_eq!(preset.tools.allow, vec!["Read", "Grep"]);
        assert!(preset.delegate_only);
        assert_eq!(preset.max_iterations, Some(5));
        assert!(parse_agent_md("+++\nname = \"x\"\nno closing").is_err());
    }

    #[test]
    fn test_merge_does_not_override_toml() {
        let mut presets = HashMap::new();
        presets.insert("reviewer".to_string(), AgentPreset {
            model: Some("opus".into()),
            ..Default::default()
        });

        let mut defs = HashMap::new();
        defs.insert("reviewer".to_string(), AgentPreset {
            model: Some("haiku".into()),
            ..Default::default()
        });
        defs.insert("scout".to_string(), AgentPreset {
            model: Some("sonnet".into()),
            ..Default::default()
        });

        merge_agent_defs(&mut presets, defs);

        // TOML preset should be preserved.
        assert_eq!(presets["reviewer"].model.as_deref(), Some("opus"));
        // New def should be added.
        assert_eq!(presets["scout"].model.as_deref(), Some("sonnet"));
    }

    #[test]
    fn test_merge_overrides_builtin_default() {
        let mut presets = crate::schema::default_agent_presets();

        let mut defs = HashMap::new();
        defs.insert("research".to_string(), AgentPreset {
            model: Some("sonnet".into()),
            identity: AgentIdentity {
                name: Some("Local Researcher".into()),
                ..Default::default()
            },
            ..Default::default()
        });

        merge_agent_defs(&mut presets, defs);

        assert_eq!(presets["research"].model.as_deref(), Some("sonnet"));
        assert_eq!(
            presets["research"].identity.name.as_deref(),
            Some("Local Researcher")
        );
        assert!(presets.contains_key("coder"));
    }

    #[test]
    fn test_project_overrides_user() {
        let user_dir = tempfile::tempdir().unwrap();
        let project_dir = tempfile::tempdir().unwrap();

        let user_agents = user_dir.path().to_path_buf();
        let project_agents = project_dir.path().to_path_buf();

        std::fs::write(
            user_agents.join("reviewer.md"),
            "---\nname: reviewer\nmodel: haiku\n---\nUser version.",
        )
        .unwrap();
        std::fs::write(
            project_agents.join("reviewer.md"),
            "---\nname: reviewer\nmodel: sonnet\n---\nProject version.",
        )
        .unwrap();

        let mut defs = HashMap::new();
        load_defs_from_dir(&user_agents, &mut defs, LegacyYaml::Warn);
        load_defs_from_dir(&project_agents, &mut defs, LegacyYaml::Warn); // project overrides user

        assert_eq!(defs["reviewer"].model.as_deref(), Some("sonnet"));
        assert_eq!(
            defs["reviewer"].system_prompt_suffix.as_deref(),
            Some("Project version.")
        );
    }

    #[test]
    fn test_render_round_trips_web_ui_fields() {
        let preset = AgentPreset {
            identity: AgentIdentity {
                name: Some("Code Reviewer".into()),
                emoji: Some("🔎".into()),
                theme: Some("careful".into()),
            },
            model: Some("haiku".into()),
            tools: PresetToolPolicy {
                allow: vec!["Read".into(), "Grep".into()],
                deny: vec!["exec".into()],
            },
            system_prompt_suffix: Some("Review for correctness.".into()),
            delegate_only: true,
            timeout_secs: Some(45),
            ..Default::default()
        };

        let rendered = render_agent_md("reviewer", &preset).unwrap();
        let (name, parsed) = parse_agent_md(&rendered).unwrap();

        assert_eq!(name, "reviewer");
        assert_eq!(parsed.identity.name.as_deref(), Some("Code Reviewer"));
        assert_eq!(parsed.identity.emoji.as_deref(), Some("🔎"));
        assert_eq!(parsed.model.as_deref(), Some("haiku"));
        assert_eq!(parsed.tools.allow, vec!["Read", "Grep"]);
        assert_eq!(parsed.tools.deny, vec!["exec"]);
        assert!(parsed.delegate_only);
        assert_eq!(parsed.timeout_secs, Some(45));
        assert_eq!(
            parsed.system_prompt_suffix.as_deref(),
            Some("Review for correctness.")
        );
    }

    #[test]
    fn test_render_round_trips_advanced_fields() {
        use crate::schema::{
            McpServerId, PresetMcpPolicy, PresetSandboxMode, PresetSandboxPolicy,
            PresetSkillPolicy, ReasoningEffort,
        };

        let preset = AgentPreset {
            identity: AgentIdentity {
                name: Some("Secure Agent".into()),
                ..Default::default()
            },
            reasoning_effort: Some(ReasoningEffort::High),
            mcp: PresetMcpPolicy::Allow(vec![McpServerId::new("github"), McpServerId::new("jira")]),
            sandbox: PresetSandboxPolicy {
                mode: Some(PresetSandboxMode::All),
            },
            skills: PresetSkillPolicy {
                allow: Some(vec!["code-review".into(), "testing".into()]),
                deny: Some(vec!["deploy".into()]),
            },
            ..Default::default()
        };

        let rendered = render_agent_md("secure", &preset).unwrap();
        let (name, parsed) = parse_agent_md(&rendered).unwrap();

        assert_eq!(name, "secure");
        assert_eq!(parsed.reasoning_effort, Some(ReasoningEffort::High));
        assert!(matches!(parsed.mcp, PresetMcpPolicy::Allow(ref servers) if servers.len() == 2));
        if let PresetMcpPolicy::Allow(servers) = &parsed.mcp {
            assert_eq!(servers[0].as_str(), "github");
            assert_eq!(servers[1].as_str(), "jira");
        }
        assert_eq!(parsed.sandbox.mode, Some(PresetSandboxMode::All));
        assert_eq!(
            parsed.skills.allow.as_deref(),
            Some(["code-review".to_string(), "testing".to_string()].as_slice())
        );
        assert_eq!(
            parsed.skills.deny.as_deref(),
            Some(["deploy".to_string()].as_slice())
        );
    }

    #[test]
    fn test_render_round_trips_mcp_deny() {
        use crate::schema::{McpServerId, PresetMcpPolicy};

        let preset = AgentPreset {
            identity: AgentIdentity {
                name: Some("Limited".into()),
                ..Default::default()
            },
            mcp: PresetMcpPolicy::Deny(vec![McpServerId::new("risky-server")]),
            ..Default::default()
        };

        let rendered = render_agent_md("limited", &preset).unwrap();
        let (_, parsed) = parse_agent_md(&rendered).unwrap();

        assert!(matches!(parsed.mcp, PresetMcpPolicy::Deny(ref s) if s.len() == 1));
        if let PresetMcpPolicy::Deny(servers) = &parsed.mcp {
            assert_eq!(servers[0].as_str(), "risky-server");
        }
    }

    #[test]
    fn test_render_round_trips_sandbox_non_main() {
        use crate::schema::{PresetSandboxMode, PresetSandboxPolicy};

        let preset = AgentPreset {
            identity: AgentIdentity {
                name: Some("Sandboxed".into()),
                ..Default::default()
            },
            sandbox: PresetSandboxPolicy {
                mode: Some(PresetSandboxMode::NonMain),
            },
            ..Default::default()
        };

        let rendered = render_agent_md("sandboxed", &preset).unwrap();
        let (_, parsed) = parse_agent_md(&rendered).unwrap();

        assert_eq!(parsed.sandbox.mode, Some(PresetSandboxMode::NonMain));
    }

    #[test]
    fn test_render_preserves_empty_skills_allow() {
        use crate::schema::PresetSkillPolicy;

        let preset = AgentPreset {
            identity: AgentIdentity {
                name: Some("No Skills".into()),
                ..Default::default()
            },
            skills: PresetSkillPolicy {
                allow: Some(Vec::new()),
                deny: None,
            },
            ..Default::default()
        };

        let rendered = render_agent_md("no-skills", &preset).unwrap();
        let (_, parsed) = parse_agent_md(&rendered).unwrap();

        assert_eq!(parsed.skills.allow, Some(Vec::new()));
    }
}
