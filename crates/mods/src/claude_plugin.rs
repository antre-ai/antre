//! Claude Code plugins (`.claude-plugin/plugin.json` and the default
//! `commands/`, `agents/`, `skills/`, `output-styles/`, `hooks/hooks.json`
//! and `.mcp.json`) read into a description a mod can carry.
//!
//! Hooks and stdio MCP servers run programs, so they ask for `exec`; HTTP MCP
//! servers ask for `net:<host>`; agents, skills, commands and output styles
//! ask for `instructions`. Format: <https://code.claude.com/docs/en/plugins-reference>.

use std::{
    collections::BTreeMap,
    fs,
    path::{Component, Path, PathBuf},
};

use {antre_common::hooks::HookEvent, serde::Serialize};

use crate::{
    capability::{Capability, CapabilitySet, HookMode, NetHost},
    error::{Error, Result},
};

/// Where the manifest lives inside a plugin.
pub const PLUGIN_MANIFEST: &str = ".claude-plugin/plugin.json";

/// Mods built from Claude Code plugins use this publisher.
pub const PLUGIN_PUBLISHER: &str = "claude-plugin";

const MAX_JSON_BYTES: u64 = 256 * 1024;
const MAX_COMPONENTS: usize = 256;

/// One Markdown component (command, agent, output style) or skill folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginFile {
    /// Name as Claude Code shows it, without the plugin prefix.
    pub name: String,
    /// Path relative to the plugin root.
    pub path: PathBuf,
}

/// A `type: "command"` hook from `hooks.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginHook {
    pub event: HookEvent,
    /// Tool-name pattern (`Write|Edit`); `None` matches every tool.
    pub matcher: Option<String>,
    /// Shell command; `${CLAUDE_PLUGIN_ROOT}` is set when it runs.
    pub command: String,
    pub timeout_secs: Option<u64>,
}

/// How an MCP server is reached.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "transport", rename_all = "snake_case")]
pub enum McpTransport {
    Stdio {
        command: String,
        args: Vec<String>,
        env: BTreeMap<String, String>,
    },
    Http {
        url: String,
        /// `type: "sse"`: the older SSE transport instead of streamable HTTP.
        sse: bool,
        headers: BTreeMap<String, String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginMcpServer {
    pub name: String,
    #[serde(flatten)]
    pub transport: McpTransport,
}

/// Everything a plugin contributes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ClaudePlugin {
    pub name: String,
    pub version: Option<String>,
    pub description: String,
    pub author: Option<String>,
    pub license: Option<String>,
    pub commands: Vec<PluginFile>,
    pub agents: Vec<PluginFile>,
    pub skills: Vec<PluginFile>,
    pub output_styles: Vec<PluginFile>,
    pub hooks: Vec<PluginHook>,
    pub mcp_servers: Vec<PluginMcpServer>,
    /// Parts Antre does not support, so they are left out (unknown hook
    /// events, non-command hooks, unreachable MCP hosts, …).
    pub skipped: Vec<String>,
}

#[derive(Debug, Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct RawManifest {
    name: Option<String>,
    version: Option<String>,
    description: Option<String>,
    author: Option<RawAuthor>,
    license: Option<String>,
    commands: Option<PathList>,
    agents: Option<PathList>,
    skills: Option<PathList>,
    output_styles: Option<PathList>,
    hooks: Option<serde_json::Value>,
    mcp_servers: Option<serde_json::Value>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(untagged)]
enum RawAuthor {
    Object { name: String },
    Name(String),
}

#[derive(Debug, serde::Deserialize)]
#[serde(untagged)]
enum PathList {
    One(String),
    Many(Vec<String>),
}

impl PathList {
    fn into_vec(self) -> Vec<String> {
        match self {
            Self::One(path) => vec![path],
            Self::Many(paths) => paths,
        }
    }
}

fn invalid(message: impl Into<String>) -> Error {
    Error::Manifest(message.into())
}

/// Whether `root` looks like a Claude Code plugin.
#[must_use]
pub fn is_claude_plugin(root: &Path) -> bool {
    root.join(PLUGIN_MANIFEST).is_file()
}

/// A plugin path from the manifest: `./`-relative, inside the root, existing.
fn manifest_path(root: &Path, field: &str, value: &str) -> Result<PathBuf> {
    let Some(rest) = value.strip_prefix("./") else {
        return Err(invalid(format!(
            "`{field}` path `{value}` must start with `./`"
        )));
    };
    let relative = Path::new(rest);
    if value.contains('\\')
        || !relative
            .components()
            .all(|component| matches!(component, Component::Normal(_) | Component::CurDir))
    {
        return Err(invalid(format!(
            "`{field}` path `{value}` must stay inside the plugin"
        )));
    }
    if !root.join(relative).exists() {
        return Err(invalid(format!("`{field}` path `{value}` does not exist")));
    }
    Ok(relative.to_path_buf())
}

fn read_json(path: &Path) -> Result<serde_json::Value> {
    let meta = fs::metadata(path)?;
    if meta.len() > MAX_JSON_BYTES {
        return Err(invalid(format!(
            "{} is larger than 256 KiB",
            path.display()
        )));
    }
    Ok(serde_json::from_str(&fs::read_to_string(path)?)?)
}

/// Markdown files under `dir` (recursively), named by their path without
/// the extension, `/`-separated.
fn markdown_files(root: &Path, dir: &Path, out: &mut Vec<PluginFile>) -> Result<()> {
    let full = root.join(dir);
    if full.is_file() {
        if full.extension().is_some_and(|ext| ext == "md") {
            let name = dir
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned());
            out.push(PluginFile {
                name: name.unwrap_or_default(),
                path: dir.to_path_buf(),
            });
        }
        return Ok(());
    }
    if !full.is_dir() {
        return Ok(());
    }
    for entry in walkdir::WalkDir::new(&full)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_map(std::result::Result::ok)
        .filter(|entry| entry.file_type().is_file())
    {
        let path = entry.path();
        if path.extension().is_none_or(|ext| ext != "md") {
            continue;
        }
        let Ok(within) = path.strip_prefix(&full) else {
            continue;
        };
        let name = within
            .with_extension("")
            .components()
            .map(|component| component.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/");
        out.push(PluginFile {
            name,
            path: dir.join(within),
        });
    }
    Ok(())
}

/// Skill folders (holding `SKILL.md`) directly under `dir`, or `dir` itself.
fn skill_dirs(root: &Path, dir: &Path, out: &mut Vec<PluginFile>) -> Result<()> {
    let full = root.join(dir);
    let name_of = |path: &Path| {
        path.file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    if full.join("SKILL.md").is_file() {
        out.push(PluginFile {
            name: name_of(&full),
            path: dir.to_path_buf(),
        });
        return Ok(());
    }
    let Ok(entries) = fs::read_dir(&full) else {
        return Ok(());
    };
    let mut found: Vec<PluginFile> = entries
        .filter_map(std::result::Result::ok)
        .filter(|entry| entry.path().join("SKILL.md").is_file())
        .map(|entry| PluginFile {
            name: entry.file_name().to_string_lossy().into_owned(),
            path: dir.join(entry.file_name()),
        })
        .collect();
    found.sort_by(|left, right| left.name.cmp(&right.name));
    out.extend(found);
    Ok(())
}

impl ClaudePlugin {
    /// Read the plugin at `root`, whose `.claude-plugin/plugin.json` must
    /// give a `name`: it becomes the mod id, so it cannot depend on the folder.
    pub fn load(root: &Path) -> Result<Self> {
        let raw: RawManifest = serde_json::from_value(read_json(&root.join(PLUGIN_MANIFEST))?)?;
        let name = raw
            .name
            .clone()
            .ok_or_else(|| invalid(format!("{PLUGIN_MANIFEST} must set `name`")))?;
        check_plugin_name(&name)?;

        let mut plugin = Self {
            name,
            version: raw.version.clone(),
            description: raw.description.clone().unwrap_or_default(),
            author: raw.author.as_ref().map(|author| match author {
                RawAuthor::Object { name } | RawAuthor::Name(name) => name.clone(),
            }),
            license: raw.license.clone(),
            commands: Vec::new(),
            agents: Vec::new(),
            skills: Vec::new(),
            output_styles: Vec::new(),
            hooks: Vec::new(),
            mcp_servers: Vec::new(),
            skipped: Vec::new(),
        };
        plugin.load_components(root, raw)?;
        let total = plugin.commands.len()
            + plugin.agents.len()
            + plugin.skills.len()
            + plugin.output_styles.len()
            + plugin.hooks.len()
            + plugin.mcp_servers.len();
        if total > MAX_COMPONENTS {
            return Err(invalid(format!(
                "plugin has more than {MAX_COMPONENTS} components"
            )));
        }
        Ok(plugin)
    }

    fn load_components(&mut self, root: &Path, raw: RawManifest) -> Result<()> {
        // `commands`, `agents` and `outputStyles` replace the default folder;
        // `skills` adds to it; hooks and MCP servers merge with the defaults.
        let dirs = |field: &str, list: Option<PathList>, default: &str| -> Result<Vec<PathBuf>> {
            match list {
                Some(list) => list
                    .into_vec()
                    .iter()
                    .map(|value| manifest_path(root, field, value))
                    .collect(),
                None => Ok(vec![PathBuf::from(default)]),
            }
        };
        for dir in dirs("commands", raw.commands, "commands")? {
            markdown_files(root, &dir, &mut self.commands)?;
        }
        for dir in dirs("agents", raw.agents, "agents")? {
            markdown_files(root, &dir, &mut self.agents)?;
        }
        for dir in dirs("outputStyles", raw.output_styles, "output-styles")? {
            markdown_files(root, &dir, &mut self.output_styles)?;
        }
        let mut skill_roots = vec![PathBuf::from("skills")];
        if let Some(list) = raw.skills {
            for value in list.into_vec() {
                if value == "." {
                    skill_roots.push(PathBuf::new());
                } else {
                    skill_roots.push(manifest_path(root, "skills", &value)?);
                }
            }
        }
        for dir in skill_roots {
            skill_dirs(root, &dir, &mut self.skills)?;
        }
        self.skills.dedup_by(|left, right| left.path == right.path);

        let default_hooks = root.join("hooks/hooks.json");
        if default_hooks.is_file() {
            self.add_hooks_file(&read_json(&default_hooks)?)?;
        }
        for value in json_entries(raw.hooks) {
            match value {
                serde_json::Value::String(path) => {
                    let relative = manifest_path(root, "hooks", &path)?;
                    self.add_hooks_file(&read_json(&root.join(relative))?)?;
                },
                serde_json::Value::Object(_) => self.add_hook_map(&value)?,
                _ => return Err(invalid("`hooks` must be a path, an object or a list")),
            }
        }

        let default_mcp = root.join(".mcp.json");
        if default_mcp.is_file() {
            self.add_mcp_servers(&read_json(&default_mcp)?)?;
        }
        for value in json_entries(raw.mcp_servers) {
            match value {
                serde_json::Value::String(path) if path.starts_with("https://") => {
                    self.skipped.push(format!(
                        "MCP bundle {path}: remote bundles are not supported"
                    ))
                },
                serde_json::Value::String(path) => {
                    let relative = manifest_path(root, "mcpServers", &path)?;
                    self.add_mcp_servers(&read_json(&root.join(relative))?)?;
                },
                serde_json::Value::Object(_) => {
                    self.add_mcp_servers(&serde_json::json!({ "mcpServers": value }))?;
                },
                _ => return Err(invalid("`mcpServers` must be a path or an object")),
            }
        }
        Ok(())
    }

    /// A hooks file wraps the event map in `"hooks"`; Claude Code refuses a
    /// bare event map, and so does this.
    fn add_hooks_file(&mut self, value: &serde_json::Value) -> Result<()> {
        let map = value
            .get("hooks")
            .ok_or_else(|| invalid("hooks file must have a top-level \"hooks\" object"))?;
        self.add_hook_map(map)
    }

    fn add_hook_map(&mut self, map: &serde_json::Value) -> Result<()> {
        let map = map
            .as_object()
            .ok_or_else(|| invalid("hooks must map event names to lists"))?;
        for (event_name, groups) in map {
            let Ok(event) = event_name.parse::<HookEvent>() else {
                self.skipped
                    .push(format!("hook event {event_name}: not supported by Antre"));
                continue;
            };
            let groups = groups
                .as_array()
                .ok_or_else(|| invalid(format!("hooks for {event_name} must be a list")))?;
            for group in groups {
                let matcher = group
                    .get("matcher")
                    .and_then(serde_json::Value::as_str)
                    .map(str::trim)
                    .filter(|matcher| !matcher.is_empty() && *matcher != "*")
                    .map(String::from);
                let handlers = group
                    .get("hooks")
                    .and_then(serde_json::Value::as_array)
                    .ok_or_else(|| {
                        invalid(format!("{event_name} entries need a \"hooks\" list"))
                    })?;
                for handler in handlers {
                    let kind = handler
                        .get("type")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("command");
                    let command = handler.get("command").and_then(serde_json::Value::as_str);
                    match (kind, command) {
                        ("command", Some(command)) if !command.trim().is_empty() => {
                            self.hooks.push(PluginHook {
                                event,
                                matcher: matcher.clone(),
                                command: command.to_string(),
                                timeout_secs: handler
                                    .get("timeout")
                                    .and_then(serde_json::Value::as_u64),
                            });
                        },
                        ("command", _) => {
                            return Err(invalid(format!(
                                "{event_name} command hook has no command"
                            )));
                        },
                        (other, _) => self.skipped.push(format!(
                            "{event_name} hook of type {other}: only command hooks are supported"
                        )),
                    }
                }
            }
        }
        Ok(())
    }

    fn add_mcp_servers(&mut self, value: &serde_json::Value) -> Result<()> {
        let Some(servers) = value
            .get("mcpServers")
            .and_then(serde_json::Value::as_object)
        else {
            return Err(invalid("MCP file must have a \"mcpServers\" object"));
        };
        for (name, server) in servers {
            if self
                .mcp_servers
                .iter()
                .any(|existing| &existing.name == name)
            {
                continue;
            }
            let transport =
                if let Some(command) = server.get("command").and_then(serde_json::Value::as_str) {
                    McpTransport::Stdio {
                        command: command.to_string(),
                        args: string_list(server.get("args")),
                        env: string_map(server.get("env")),
                    }
                } else if let Some(url) = server.get("url").and_then(serde_json::Value::as_str) {
                    if url_host(url)
                        .and_then(|host| NetHost::parse(host).ok())
                        .is_none()
                    {
                        self.skipped.push(format!(
                            "MCP server {name}: {url} is not a public https host"
                        ));
                        continue;
                    }
                    McpTransport::Http {
                        url: url.to_string(),
                        sse: server.get("type").and_then(serde_json::Value::as_str) == Some("sse"),
                        headers: string_map(server.get("headers")),
                    }
                } else {
                    return Err(invalid(format!(
                        "MCP server {name} needs a \"command\" or a \"url\""
                    )));
                };
            self.mcp_servers.push(PluginMcpServer {
                name: name.clone(),
                transport,
            });
        }
        Ok(())
    }

    /// What installing this plugin would let it do.
    #[must_use]
    pub fn capabilities(&self) -> CapabilitySet {
        let mut set = CapabilitySet::new();
        if !(self.commands.is_empty()
            && self.agents.is_empty()
            && self.skills.is_empty()
            && self.output_styles.is_empty())
        {
            set.insert(Capability::Instructions);
        }
        for hook in &self.hooks {
            set.insert(Capability::Exec);
            let mode = if hook.event.is_read_only() {
                HookMode::Observe
            } else {
                HookMode::Intercept
            };
            set.insert(Capability::Hook {
                event: hook.event,
                mode,
            });
        }
        for server in &self.mcp_servers {
            match &server.transport {
                McpTransport::Stdio { .. } => set.insert(Capability::Exec),
                McpTransport::Http { url, .. } => {
                    if let Some(host) = url_host(url).and_then(|host| NetHost::parse(host).ok()) {
                        set.insert(Capability::Net(host));
                    }
                },
            }
        }
        set
    }
}

fn json_entries(value: Option<serde_json::Value>) -> Vec<serde_json::Value> {
    match value {
        None | Some(serde_json::Value::Null) => Vec::new(),
        Some(serde_json::Value::Array(items)) => items,
        Some(other) => vec![other],
    }
}

fn string_map(value: Option<&serde_json::Value>) -> BTreeMap<String, String> {
    value
        .and_then(serde_json::Value::as_object)
        .map(|map| {
            map.iter()
                .filter_map(|(key, value)| {
                    value.as_str().map(|value| (key.clone(), value.to_string()))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn string_list(value: Option<&serde_json::Value>) -> Vec<String> {
    value
        .and_then(serde_json::Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

/// The host of an `https://` URL, without user info or port.
fn url_host(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("https://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit('@').next()?;
    let host = host_port.split(':').next()?;
    (!host.is_empty()).then_some(host)
}

/// Claude Code plugin names are kebab-case and become the mod name.
fn check_plugin_name(name: &str) -> Result<()> {
    let valid = !name.is_empty()
        && name.len() <= 48
        && name.starts_with(|ch: char| ch.is_ascii_lowercase() || ch.is_ascii_digit())
        && !name.ends_with('-')
        && name
            .chars()
            .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-');
    if valid {
        Ok(())
    } else {
        Err(invalid(format!(
            "plugin name `{name}` must be kebab-case: [a-z0-9-], at most 48 characters"
        )))
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, path: &str, content: &str) {
        let path = root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn full_plugin() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        write(
            root,
            PLUGIN_MANIFEST,
            r#"{"name": "deploy-tools", "version": "1.2.0", "description": "Deploy helpers",
                "author": {"name": "Example Team"}, "license": "MIT",
                "mcpServers": {"docs": {"type": "sse", "url": "https://mcp.example.com/sse", "headers": {"X-Key": "${DOCS_KEY}"}}}}"#,
        );
        write(root, "commands/ship.md", "Ship it");
        write(
            root,
            "agents/reviewer.md",
            "---\nname: reviewer\ndescription: d\n---\n",
        );
        write(
            root,
            "agents/review/security.md",
            "---\nname: security\ndescription: d\n---\n",
        );
        write(root, "skills/release/SKILL.md", "---\nname: release\n---\n");
        write(root, "skills/notes.txt", "not a skill");
        write(root, "output-styles/terse.md", "Be terse.");
        write(
            root,
            "hooks/hooks.json",
            r#"{"hooks": {
                "PreToolUse": [{"matcher": "Write|Edit", "hooks": [{"type": "command", "command": "\"${CLAUDE_PLUGIN_ROOT}\"/check.sh", "timeout": 30}]}],
                "SessionEnd": [{"hooks": [{"type": "command", "command": "./log.sh"}]}],
                "Notification": [{"hooks": [{"type": "command", "command": "./n.sh"}]}],
                "Stop": [{"hooks": [{"type": "prompt", "prompt": "check"}]}]
            }}"#,
        );
        write(
            root,
            ".mcp.json",
            r#"{"mcpServers": {"db": {"command": "${CLAUDE_PLUGIN_ROOT}/bin/db", "args": ["--ro"], "env": {"MODE": "ro"}},
                "local": {"url": "http://localhost:3000"}}}"#,
        );
        tmp
    }

    #[test]
    fn reads_every_component() {
        let tmp = full_plugin();
        let plugin = ClaudePlugin::load(tmp.path()).unwrap();
        assert_eq!(plugin.name, "deploy-tools");
        assert_eq!(plugin.version.as_deref(), Some("1.2.0"));
        assert_eq!(plugin.author.as_deref(), Some("Example Team"));
        let names = |files: &[PluginFile]| files.iter().map(|f| f.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&plugin.commands), vec!["ship"]);
        assert_eq!(names(&plugin.agents), vec!["review/security", "reviewer"]);
        assert_eq!(names(&plugin.skills), vec!["release"]);
        assert_eq!(names(&plugin.output_styles), vec!["terse"]);

        assert_eq!(plugin.hooks.len(), 2);
        let pre = &plugin.hooks[0];
        assert_eq!(pre.event, HookEvent::BeforeToolCall);
        assert_eq!(pre.matcher.as_deref(), Some("Write|Edit"));
        assert_eq!(pre.timeout_secs, Some(30));

        let servers: Vec<&str> = plugin.mcp_servers.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(servers, vec!["db", "docs"]);
        assert_eq!(plugin.mcp_servers[0].transport, McpTransport::Stdio {
            command: "${CLAUDE_PLUGIN_ROOT}/bin/db".into(),
            args: vec!["--ro".into()],
            env: BTreeMap::from([("MODE".to_string(), "ro".to_string())]),
        });
        assert_eq!(plugin.mcp_servers[1].transport, McpTransport::Http {
            url: "https://mcp.example.com/sse".into(),
            sse: true,
            headers: BTreeMap::from([("X-Key".to_string(), "${DOCS_KEY}".to_string())]),
        });
        assert_eq!(plugin.skipped.len(), 3, "{:?}", plugin.skipped);
    }

    #[test]
    fn capabilities_cover_programs_hosts_and_instructions() {
        let tmp = full_plugin();
        let plugin = ClaudePlugin::load(tmp.path()).unwrap();
        let caps: Vec<String> = plugin
            .capabilities()
            .iter()
            .map(ToString::to_string)
            .collect();
        assert_eq!(caps, vec![
            "exec",
            "hook:PreToolUse:intercept",
            "hook:SessionEnd:observe",
            "instructions",
            "net:mcp.example.com",
        ]);
    }

    #[test]
    fn manifest_paths_replace_or_add_to_defaults() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        write(
            root,
            PLUGIN_MANIFEST,
            r#"{"name": "p", "commands": "./cmds/", "agents": ["./extra/a.md"], "skills": ["./more"]}"#,
        );
        write(root, "commands/default.md", "ignored: replaced");
        write(root, "cmds/go.md", "go");
        write(root, "extra/a.md", "a");
        write(root, "skills/one/SKILL.md", "one");
        write(root, "more/two/SKILL.md", "two");
        let plugin = ClaudePlugin::load(root).unwrap();
        assert_eq!(plugin.commands[0].name, "go");
        assert_eq!(plugin.agents[0].path, PathBuf::from("extra/a.md"));
        let skills: Vec<&str> = plugin.skills.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(skills, vec!["one", "two"]);
    }

    #[test]
    fn manifest_paths_must_be_dot_relative_inside_and_existing() {
        for (value, reason) in [
            ("commands/", "must start with `./`"),
            ("./../outside", "must stay inside"),
            ("./missing", "does not exist"),
        ] {
            let tmp = tempfile::tempdir().unwrap();
            write(
                tmp.path(),
                PLUGIN_MANIFEST,
                &format!(r#"{{"name": "p", "commands": "{value}"}}"#),
            );
            let error = ClaudePlugin::load(tmp.path()).unwrap_err().to_string();
            assert!(error.contains(reason), "{value}: {error}");
        }
    }

    #[test]
    fn name_is_required_and_kebab_case() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), PLUGIN_MANIFEST, r#"{"description": "no name"}"#);
        let error = ClaudePlugin::load(tmp.path()).unwrap_err().to_string();
        assert!(error.contains("must set `name`"), "{error}");
        write(tmp.path(), PLUGIN_MANIFEST, r#"{"name": "My Plugin"}"#);
        assert!(ClaudePlugin::load(tmp.path()).is_err());
    }

    #[test]
    fn bare_event_maps_in_hook_files_are_refused() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), PLUGIN_MANIFEST, r#"{"name": "p"}"#);
        write(tmp.path(), "hooks/hooks.json", r#"{"PreToolUse": []}"#);
        let error = ClaudePlugin::load(tmp.path()).unwrap_err().to_string();
        assert!(error.contains("top-level \"hooks\""), "{error}");
    }

    #[test]
    fn url_hosts_drop_user_info_and_ports() {
        assert_eq!(
            url_host("https://u:p@api.example.com:8443/x"),
            Some("api.example.com")
        );
        assert_eq!(url_host("http://api.example.com"), None);
    }
}
