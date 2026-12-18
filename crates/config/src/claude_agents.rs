//! Claude Code subagent definitions (`.claude/agents/*.md`).
//!
//! The files use YAML frontmatter between `---` lines with Claude Code's field
//! names (`description`, `tools`, `disallowedTools`, `model`, …); the body is
//! the agent's system prompt. They become [`AgentPreset`]s next to Antre's own
//! `+++` definitions, so `spawn_agent` and the web UI see them the same way.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

use tracing::{debug, warn};

use crate::schema::{AgentIdentity, AgentPreset, PresetToolPolicy, ReasoningEffort};

/// Claude Code rejects longer names.
const MAX_NAME_LEN: usize = 256;

/// Recursion bound for the scan of an agents directory.
const MAX_SCAN_DEPTH: usize = 8;

#[derive(Debug, Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct ClaudeAgentFrontmatter {
    name: Option<String>,
    description: Option<String>,
    tools: Option<NameList>,
    disallowed_tools: Option<NameList>,
    model: Option<String>,
    account: Option<String>,
    effort: Option<String>,
    max_turns: Option<u64>,
    skills: Option<NameList>,
    compaction_model: Option<String>,
    compaction_account: Option<String>,
    compaction_instructions: Option<String>,
}

/// Claude Code accepts `Read, Grep` as well as a YAML list.
#[derive(Debug, serde::Deserialize)]
#[serde(untagged)]
enum NameList {
    Csv(String),
    List(Vec<String>),
}

impl NameList {
    fn into_vec(self) -> Vec<String> {
        let items = match self {
            Self::Csv(value) => split_top_level_commas(&value),
            Self::List(values) => values,
        };
        items
            .into_iter()
            .map(|item| item.trim().to_string())
            .filter(|item| !item.is_empty())
            .collect()
    }
}

/// Split on commas outside parentheses, so `Agent(a, b), Read` stays two items.
fn split_top_level_commas(value: &str) -> Vec<String> {
    let mut items = Vec::new();
    let mut depth = 0usize;
    let mut current = String::new();
    for ch in value.chars() {
        match ch {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                items.push(std::mem::take(&mut current));
                continue;
            },
            _ => {},
        }
        current.push(ch);
    }
    items.push(current);
    items
}

/// Why a file in an agents directory was not loaded.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ClaudeAgentError {
    #[error("frontmatter must open with '---' on the first line")]
    NoFrontmatter,
    #[error("missing closing '---' frontmatter delimiter")]
    UnclosedFrontmatter,
    #[error("invalid YAML frontmatter: {0}")]
    Yaml(String),
    #[error("agent '{0}' has no description")]
    MissingDescription(String),
    #[error("invalid agent name '{0}': at most 256 characters, no ':', not starting with '-'")]
    InvalidName(String),
    #[error("invalid effort '{0}'")]
    InvalidEffort(String),
}

/// Parse a Claude Code subagent file.
///
/// `Ok(None)` means the file has no `name` and is documentation, which
/// Claude Code skips too.
pub fn parse_claude_agent_md(
    content: &str,
) -> Result<Option<(String, AgentPreset)>, ClaudeAgentError> {
    let rest = content
        .strip_prefix('\u{feff}')
        .unwrap_or(content)
        .strip_prefix("---")
        .filter(|rest| rest.starts_with('\n') || rest.starts_with("\r\n"))
        .ok_or(ClaudeAgentError::NoFrontmatter)?;
    let (frontmatter, body) = split_closing(rest).ok_or(ClaudeAgentError::UnclosedFrontmatter)?;
    let fm: ClaudeAgentFrontmatter = if frontmatter.trim().is_empty() {
        ClaudeAgentFrontmatter::default()
    } else {
        serde_yaml::from_str(frontmatter)
            .map_err(|error| ClaudeAgentError::Yaml(error.to_string()))?
    };

    let Some(name) = fm.name.map(|name| name.trim().to_string()) else {
        return Ok(None);
    };
    if name.is_empty()
        || name.chars().count() > MAX_NAME_LEN
        || name.contains(':')
        || name.starts_with('-')
    {
        return Err(ClaudeAgentError::InvalidName(name));
    }
    let description = fm
        .description
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| ClaudeAgentError::MissingDescription(name.clone()))?;
    let reasoning_effort = fm
        .effort
        .as_deref()
        .map(|value| {
            ReasoningEffort::try_from(value)
                .map_err(|_| ClaudeAgentError::InvalidEffort(value.to_string()))
        })
        .transpose()?;

    let body = body.trim();
    let preset = AgentPreset {
        identity: AgentIdentity {
            name: Some(name.clone()),
            ..Default::default()
        },
        description: Some(description),
        model: fm.model.as_deref().and_then(resolve_model_alias),
        account: fm.account,
        tools: PresetToolPolicy {
            allow: map_tool_names(fm.tools.map(NameList::into_vec).unwrap_or_default()),
            deny: map_tool_names(
                fm.disallowed_tools
                    .map(NameList::into_vec)
                    .unwrap_or_default(),
            ),
        },
        system_prompt_suffix: (!body.is_empty()).then(|| body.to_string()),
        max_iterations: fm.max_turns,
        reasoning_effort,
        compaction_model: fm.compaction_model.as_deref().and_then(resolve_model_alias),
        compaction_account: fm.compaction_account,
        compaction_instructions: fm.compaction_instructions,
        skills: crate::schema::PresetSkillPolicy {
            allow: fm.skills.map(NameList::into_vec),
            deny: None,
        },
        ..Default::default()
    };
    Ok(Some((name, preset)))
}

fn split_closing(rest: &str) -> Option<(&str, &str)> {
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        if offset > 0 && line.trim_end() == "---" {
            return Some((&rest[..offset], &rest[offset + line.len()..]));
        }
        offset += line.len();
    }
    None
}

/// `inherit` keeps the parent's model; Claude Code's short aliases name the
/// current model of each family. Anything else is a model ID.
fn resolve_model_alias(model: &str) -> Option<String> {
    let model = model.trim();
    let resolved = match model {
        "" | "inherit" => return None,
        "opus" => "claude-opus-5-5",
        "sonnet" => "claude-sonnet-5-5",
        "haiku" => "claude-haiku-5-5",
        "fable" => "claude-fable-5-2",
        other => other,
    };
    Some(resolved.to_string())
}

/// Map Claude Code tool names to Antre's. File tools already share Claude
/// Code's names; permission patterns such as `Bash(git *)` keep only the tool.
fn map_tool_names(names: Vec<String>) -> Vec<String> {
    let mut mapped: Vec<String> = Vec::with_capacity(names.len());
    for name in names {
        let base = name
            .split_once('(')
            .map_or(name.as_str(), |(base, _)| base)
            .trim();
        let antre = match base {
            "Bash" => "exec",
            "BashOutput" | "KillShell" | "KillBash" => "process",
            "WebFetch" => "web_fetch",
            "WebSearch" => "web_search",
            "Task" | "Agent" => "spawn_agent",
            "TodoWrite" => "update_plan",
            "AskUserQuestion" => "ask_user",
            other => other,
        };
        if !mapped.iter().any(|existing| existing == antre) {
            mapped.push(antre.to_string());
        }
    }
    mapped
}

/// Directories scanned for Claude Code subagents, lowest priority first:
/// `~/.claude/agents`, then each `.claude/agents` from the filesystem root
/// down to `start`, so the nearest project definition wins.
#[must_use]
pub fn claude_agent_dirs(home: Option<&Path>, start: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = home
        .map(|home| home.join(".claude").join("agents"))
        .into_iter()
        .collect();
    let mut project: Vec<PathBuf> = start
        .ancestors()
        .map(|dir| dir.join(".claude").join("agents"))
        .filter(|dir| !dirs.contains(dir))
        .collect();
    project.reverse();
    dirs.extend(project);
    dirs
}

/// Load every Claude Code subagent from `dirs`, later directories overriding
/// earlier ones by name.
pub fn load_claude_agents(dirs: &[PathBuf]) -> HashMap<String, AgentPreset> {
    let mut defs = HashMap::new();
    for dir in dirs {
        let mut files = Vec::new();
        collect_md_files(dir, 0, &mut files);
        files.sort();
        for path in files {
            let Ok(content) = std::fs::read_to_string(&path) else {
                warn!(path = %path.display(), "failed to read Claude Code agent");
                continue;
            };
            match parse_claude_agent_md(&content) {
                Ok(Some((name, preset))) => {
                    debug!(name = %name, path = %path.display(), "loaded Claude Code agent");
                    defs.insert(name, preset);
                },
                Ok(None) => {},
                Err(error) => {
                    warn!(path = %path.display(), %error, "skipped Claude Code agent");
                },
            }
        }
    }
    defs
}

fn collect_md_files(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > MAX_SCAN_DEPTH {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() {
            collect_md_files(&path, depth + 1, out);
        } else if kind.is_file() && path.extension().is_some_and(|ext| ext == "md") {
            out.push(path);
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn parse(content: &str) -> (String, AgentPreset) {
        parse_claude_agent_md(content).unwrap().unwrap()
    }

    #[test]
    fn compaction_model_and_instructions_parse() {
        let (_, preset) = parse(
            "---\nname: a\ndescription: d\ncompactionModel: haiku\ncompactionInstructions: Keep the API decisions\n---\n",
        );
        assert_eq!(preset.compaction_model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(
            preset.compaction_instructions.as_deref(),
            Some("Keep the API decisions")
        );
    }

    #[test]
    fn accounts_of_both_models_parse() {
        let (_, preset) = parse(
            "---\nname: a\ndescription: d\nmodel: sonnet\naccount: work\ncompactionModel: haiku\ncompactionAccount: home\n---\n",
        );
        assert_eq!(preset.account.as_deref(), Some("work"));
        assert_eq!(preset.compaction_account.as_deref(), Some("home"));
    }

    #[test]
    fn documented_example_parses() {
        let (name, preset) = parse(
            "---\nname: code-reviewer\ndescription: Reviews code for quality and best practices\ntools: Read, Glob, Grep\nmodel: sonnet\n---\n\nYou are a senior reviewer.\n",
        );
        assert_eq!(name, "code-reviewer");
        assert_eq!(
            preset.description.as_deref(),
            Some("Reviews code for quality and best practices")
        );
        assert_eq!(preset.tools.allow, vec!["Read", "Glob", "Grep"]);
        assert_eq!(preset.model.as_deref(), Some("claude-sonnet-5-5"));
        assert_eq!(
            preset.system_prompt_suffix.as_deref(),
            Some("You are a senior reviewer.")
        );
        assert_eq!(preset.identity.name.as_deref(), Some("code-reviewer"));
    }

    #[test]
    fn tool_lists_map_to_antre_names() {
        let (_, preset) = parse(
            "---\nname: a\ndescription: d\ntools:\n  - Bash(git *)\n  - WebFetch\n  - Read\n  - mcp__github__*\ndisallowedTools: Agent(worker, researcher), Write\n---\n",
        );
        assert_eq!(preset.tools.allow, vec![
            "exec",
            "web_fetch",
            "Read",
            "mcp__github__*"
        ]);
        assert_eq!(preset.tools.deny, vec!["spawn_agent", "Write"]);
    }

    #[test]
    fn omitted_tools_and_inherit_model_mean_parent_defaults() {
        let (_, preset) = parse("---\nname: a\ndescription: d\nmodel: inherit\n---\nBody");
        assert!(preset.tools.allow.is_empty());
        assert!(preset.model.is_none());
        let (_, custom) = parse("---\nname: a\ndescription: d\nmodel: gpt-5.2\n---\n");
        assert_eq!(custom.model.as_deref(), Some("gpt-5.2"));
    }

    #[test]
    fn optional_fields_map_and_unknown_fields_are_ignored() {
        let (_, preset) = parse(
            "---\nname: a\ndescription: d\neffort: high\nmaxTurns: 7\nskills: [deploy]\ncolor: blue\npermissionMode: plan\n---\n",
        );
        assert_eq!(preset.reasoning_effort, Some(ReasoningEffort::High));
        assert_eq!(preset.max_iterations, Some(7));
        assert_eq!(preset.skills.allow, Some(vec!["deploy".to_string()]));
    }

    #[test]
    fn files_without_name_are_documentation() {
        assert_eq!(
            parse_claude_agent_md("---\ndescription: notes\n---\nreadme").unwrap(),
            None
        );
    }

    #[test]
    fn invalid_files_are_errors() {
        let cases = [
            ("no frontmatter", ClaudeAgentError::NoFrontmatter),
            (" ---\nname: a\n---\n", ClaudeAgentError::NoFrontmatter),
            (
                "---\nname: a\ndescription: d\n",
                ClaudeAgentError::UnclosedFrontmatter,
            ),
            (
                "---\nname: a\n---\n",
                ClaudeAgentError::MissingDescription("a".into()),
            ),
            (
                "---\nname: x:y\ndescription: d\n---\n",
                ClaudeAgentError::InvalidName("x:y".into()),
            ),
            (
                "---\nname: -x\ndescription: d\n---\n",
                ClaudeAgentError::InvalidName("-x".into()),
            ),
            (
                "---\nname: a\ndescription: d\neffort: extreme\n---\n",
                ClaudeAgentError::InvalidEffort("extreme".into()),
            ),
        ];
        for (content, expected) in cases {
            assert_eq!(
                parse_claude_agent_md(content).unwrap_err(),
                expected,
                "{content}"
            );
        }
        assert!(matches!(
            parse_claude_agent_md("---\nname: [\n---\n"),
            Err(ClaudeAgentError::Yaml(_))
        ));
        let long = format!("---\nname: {}\ndescription: d\n---\n", "a".repeat(257));
        assert!(matches!(
            parse_claude_agent_md(&long),
            Err(ClaudeAgentError::InvalidName(_))
        ));
    }

    #[test]
    fn dirs_go_from_user_to_nearest_project() {
        let dirs = claude_agent_dirs(Some(Path::new("/home/u")), Path::new("/w/repo/sub"));
        let expected: Vec<PathBuf> = [
            "/home/u/.claude/agents",
            "/.claude/agents",
            "/w/.claude/agents",
            "/w/repo/.claude/agents",
            "/w/repo/sub/.claude/agents",
        ]
        .iter()
        .map(PathBuf::from)
        .collect();
        assert_eq!(dirs, expected);
    }

    #[test]
    fn nearest_definition_wins_and_subfolders_are_scanned() {
        let tmp = tempfile::tempdir().unwrap();
        let user = tmp.path().join("user");
        let project = tmp.path().join("project");
        std::fs::create_dir_all(user.join("nested")).unwrap();
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(
            user.join("nested/review.md"),
            "---\nname: review\ndescription: user\n---\n",
        )
        .unwrap();
        std::fs::write(
            user.join("solo.md"),
            "---\nname: solo\ndescription: only user\n---\n",
        )
        .unwrap();
        std::fs::write(user.join("broken.md"), "---\nname: b\n---\n").unwrap();
        std::fs::write(
            user.join("notes.txt"),
            "---\nname: n\ndescription: d\n---\n",
        )
        .unwrap();
        std::fs::write(
            project.join("review.md"),
            "---\nname: review\ndescription: project\n---\n",
        )
        .unwrap();

        let defs = load_claude_agents(&[user, project, tmp.path().join("missing")]);
        let mut names: Vec<_> = defs.keys().cloned().collect();
        names.sort();
        assert_eq!(names, vec!["review", "solo"]);
        assert_eq!(defs["review"].description.as_deref(), Some("project"));
    }
}
