//! Custom slash commands: Markdown prompt files, compatible with Claude Code's
//! `.claude/commands/`. See `docs/src/slash-commands.md`.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use {serde::Serialize, walkdir::WalkDir};

/// Command files larger than this are skipped: a prompt is never this big.
const MAX_COMMAND_BYTES: u64 = 64 * 1024;
/// Commands listed per directory, so a stray huge tree cannot stall a request.
const MAX_COMMANDS_PER_DIR: usize = 500;
/// `frontend/review.md` is `/frontend:review`; deeper trees are ignored.
const MAX_DEPTH: usize = 3;

/// Where a command comes from. When two directories define the same name, the
/// first in [`command_dirs`] order wins.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CommandSource {
    /// `.antre/commands/` or `.claude/commands/` in the session's project.
    Project,
    /// Antre's own `commands/` in its config directory.
    Antre,
    /// `~/.claude/commands/`.
    Claude,
    /// An enabled Claude Code plugin mod (`/<plugin>:<command>`).
    Plugin,
}

/// A command as the slash menu lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCommand {
    pub name: String,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub argument_hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// Antre tool names the command's turn is limited to; empty for no limit.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub allowed_tools: Vec<String>,
    pub source: CommandSource,
    #[serde(skip)]
    pub body: String,
}

/// Frontmatter fields, read line by line rather than as YAML: Claude Code's
/// own examples (`argument-hint: [pr-number] [priority]`) are not valid YAML.
#[derive(Debug, Default)]
struct Frontmatter {
    description: Option<String>,
    argument_hint: Option<String>,
    model: Option<String>,
    allowed_tools: Vec<String>,
}

impl Frontmatter {
    fn parse(text: &str) -> Self {
        let mut frontmatter = Self::default();
        let mut list_key: Option<String> = None;
        for line in text.lines() {
            if let Some(item) = line.trim_start().strip_prefix("- ")
                && line.starts_with(char::is_whitespace)
                && list_key.as_deref() == Some("allowed-tools")
            {
                frontmatter.allowed_tools.push(unquote(item).to_string());
                continue;
            }
            let Some((key, value)) = line.split_once(':') else {
                continue;
            };
            if line.starts_with(char::is_whitespace) {
                continue;
            }
            let key = key.trim().to_ascii_lowercase();
            let value = unquote(value.trim()).to_string();
            list_key = value.is_empty().then(|| key.clone());
            let value = Some(value).filter(|value| !value.is_empty());
            match key.as_str() {
                "description" => frontmatter.description = value,
                "argument-hint" => frontmatter.argument_hint = value,
                "model" => frontmatter.model = value,
                "allowed-tools" => {
                    if let Some(value) = value {
                        frontmatter.allowed_tools = split_tool_list(&value);
                    }
                },
                _ => {},
            }
        }
        frontmatter
    }
}

fn unquote(value: &str) -> &str {
    let value = value.trim();
    for quote in ['"', '\''] {
        if let Some(inner) = value
            .strip_prefix(quote)
            .and_then(|rest| rest.strip_suffix(quote))
        {
            return inner;
        }
    }
    value
}

/// The directories searched for commands, highest precedence first.
#[must_use]
pub fn command_dirs(project_root: Option<&Path>) -> Vec<(PathBuf, CommandSource)> {
    let mut dirs = Vec::new();
    if let Some(root) = project_root {
        dirs.push((root.join(".antre").join("commands"), CommandSource::Project));
        dirs.push((
            root.join(".claude").join("commands"),
            CommandSource::Project,
        ));
    }
    if let Some(config) = antre_config::config_dir() {
        dirs.push((config.join("commands"), CommandSource::Antre));
    }
    if let Some(home) = antre_config::home_dir() {
        dirs.push((home.join(".claude").join("commands"), CommandSource::Claude));
    }
    dirs
}

/// Every command in `dirs`, sorted by name. A name defined twice keeps the
/// first directory's command.
#[must_use]
pub fn discover(dirs: &[(PathBuf, CommandSource)]) -> Vec<CustomCommand> {
    let mut seen = HashSet::new();
    let mut commands: Vec<CustomCommand> = dirs
        .iter()
        .flat_map(|(dir, source)| commands_in(dir, *source))
        .filter(|command| seen.insert(command.name.clone()))
        .collect();
    commands.sort_by(|left, right| left.name.cmp(&right.name));
    commands
}

/// The command called `name` in `dirs`, if any.
#[must_use]
pub fn find(dirs: &[(PathBuf, CommandSource)], name: &str) -> Option<CustomCommand> {
    dirs.iter()
        .flat_map(|(dir, source)| commands_in(dir, *source))
        .find(|command| command.name == name)
}

fn commands_in(dir: &Path, source: CommandSource) -> Vec<CustomCommand> {
    if !dir.is_dir() {
        return Vec::new();
    }
    WalkDir::new(dir)
        .max_depth(MAX_DEPTH)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "md"))
        .filter(|entry| {
            entry
                .metadata()
                .is_ok_and(|meta| meta.len() <= MAX_COMMAND_BYTES)
        })
        .take(MAX_COMMANDS_PER_DIR)
        .filter_map(|entry| {
            let name = command_name(entry.path().strip_prefix(dir).ok()?)?;
            let content = std::fs::read_to_string(entry.path()).ok()?;
            Some(parse_command(name, &content, source))
        })
        .collect()
}

/// `git/commit.md` is `git:commit`. `None` for names a slash command cannot
/// carry.
fn command_name(relative: &Path) -> Option<String> {
    let stem = relative.with_extension("");
    let parts: Vec<&str> = stem
        .components()
        .map(|part| part.as_os_str().to_str())
        .collect::<Option<_>>()?;
    let name = parts.join(":");
    let valid = !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'));
    valid.then(|| name.to_lowercase())
}

/// A command from its file content. Frontmatter is optional; without a
/// description, the body's first line describes the command.
#[must_use]
pub fn parse_command(name: String, content: &str, source: CommandSource) -> CustomCommand {
    let (frontmatter, body) = split_frontmatter(content);
    let frontmatter = frontmatter.map(Frontmatter::parse).unwrap_or_default();
    let description = frontmatter
        .description
        .or_else(|| {
            body.lines()
                .map(|line| line.trim().trim_start_matches('#').trim())
                .find(|line| !line.is_empty())
                .map(ToString::to_string)
        })
        .unwrap_or_default();
    let mut allowed: Vec<String> = Vec::new();
    for tool in frontmatter
        .allowed_tools
        .iter()
        .map(|tool| antre_tool_name(tool))
    {
        if !tool.is_empty() && !allowed.contains(&tool) {
            allowed.push(tool);
        }
    }
    CustomCommand {
        name,
        description,
        argument_hint: frontmatter.argument_hint,
        model: frontmatter.model,
        allowed_tools: allowed,
        source,
        body: body.trim().to_string(),
    }
}

fn split_frontmatter(content: &str) -> (Option<&str>, &str) {
    let trimmed = content.trim_start_matches('\u{feff}');
    let Some(after_open) = trimmed
        .strip_prefix("---\n")
        .or_else(|| trimmed.strip_prefix("---\r\n"))
    else {
        return (None, trimmed);
    };
    match after_open.find("\n---") {
        Some(close) => {
            let rest = &after_open[close + "\n---".len()..];
            let body = rest.split_once('\n').map_or("", |(_, body)| body);
            (Some(&after_open[..close]), body)
        },
        None => (None, trimmed),
    }
}

/// `Bash(git add:*), Read` is `["Bash(git add:*)", "Read"]`: commas inside
/// parentheses belong to the tool's pattern.
fn split_tool_list(line: &str) -> Vec<String> {
    let mut tools = Vec::new();
    let mut depth = 0usize;
    let mut current = String::new();
    for c in line.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                tools.push(std::mem::take(&mut current));
                continue;
            },
            _ => {},
        }
        current.push(c);
    }
    tools.push(current);
    tools
        .into_iter()
        .map(|tool| tool.trim().to_string())
        .filter(|tool| !tool.is_empty())
        .collect()
}

/// The Antre tool for a Claude Code tool name. Patterns such as
/// `Bash(git add:*)` cannot be enforced per command, so they allow the whole
/// tool. Names Claude Code does not use pass through unchanged.
fn antre_tool_name(tool: &str) -> String {
    let base = tool.split_once('(').map_or(tool, |(name, _)| name).trim();
    match base {
        "Bash" => "exec",
        "Read" | "NotebookRead" => "Read",
        "WebFetch" => "web_fetch",
        "WebSearch" => "web_search",
        "Task" => "spawn_agent",
        "TodoWrite" => "task_list",
        other => other,
    }
    .to_string()
}

/// The prompt `body` makes for `arguments`: `$ARGUMENTS` is the whole text,
/// `$1` to `$9` the words (quotes group words). Without either placeholder,
/// non-empty arguments are appended so they are not lost.
#[must_use]
pub fn expand(body: &str, arguments: &str) -> String {
    let arguments = arguments.trim();
    let words = split_words(arguments);
    let mut out = String::with_capacity(body.len() + arguments.len());
    let mut used_placeholder = false;
    let mut rest = body;
    while let Some(dollar) = rest.find('$') {
        out.push_str(&rest[..dollar]);
        let after = &rest[dollar + 1..];
        if let Some(tail) = after.strip_prefix("ARGUMENTS") {
            out.push_str(arguments);
            used_placeholder = true;
            rest = tail;
        } else if let Some(digit) = after.chars().next().filter(|c| matches!(c, '1'..='9')) {
            let index = digit as usize - '1' as usize;
            out.push_str(words.get(index).map_or("", String::as_str));
            used_placeholder = true;
            rest = &after[1..];
        } else {
            out.push('$');
            rest = after;
        }
    }
    out.push_str(rest);
    if !used_placeholder && !arguments.is_empty() {
        out.push_str("\n\nARGUMENTS: ");
        out.push_str(arguments);
    }
    out
}

fn split_words(text: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut in_word = false;
    for c in text.chars() {
        match (quote, c) {
            (Some(open), c) if c == open => quote = None,
            (Some(_), c) => current.push(c),
            (None, '"' | '\'') => {
                quote = Some(c);
                in_word = true;
            },
            (None, c) if c.is_whitespace() => {
                if in_word {
                    words.push(std::mem::take(&mut current));
                    in_word = false;
                }
            },
            (None, c) => {
                current.push(c);
                in_word = true;
            },
        }
    }
    if in_word {
        words.push(current);
    }
    words
}

#[cfg(test)]
#[path = "commands_tests.rs"]
mod tests;
