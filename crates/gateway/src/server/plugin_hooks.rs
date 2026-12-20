//! Hooks and agents of enabled Claude Code plugin mods.
//!
//! A plugin hook runs as a shell hook speaking the Claude Code protocol, with
//! `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PLUGIN_DATA` set, and only when its
//! `matcher` accepts the event: a regular expression over the tool name, the
//! `trigger` of `PreCompact` or the `source` of `SessionStart`.

use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::Arc,
    time::Duration,
};

use {
    antre_common::hooks::{CompactTrigger, HookAction, HookEvent, HookHandler, HookPayload},
    antre_mods::{
        ModId,
        claude_plugin::{ClaudePlugin, PluginHook},
    },
    antre_plugins::{hook_eligibility::missing_command_file, shell_hook::ShellHookHandler},
    async_trait::async_trait,
    tracing::warn,
};

/// Claude Code's default hook timeout.
const DEFAULT_TIMEOUT_SECS: u64 = 60;

/// A hook that runs only for the events its matcher accepts.
pub(crate) struct MatchedHook {
    inner: ShellHookHandler,
    matcher: regex::Regex,
}

impl MatchedHook {
    fn applies(&self, payload: &HookPayload) -> bool {
        let subject = match payload {
            HookPayload::BeforeToolCall { tool_name, .. }
            | HookPayload::AfterToolCall { tool_name, .. } => tool_name,
            HookPayload::SessionStart { source, .. } => source.as_str(),
            // Claude Code has no `reactive`: a plugin that asks for `auto`
            // means every compaction the user did not start.
            HookPayload::BeforeCompaction {
                trigger: CompactTrigger::Reactive,
                ..
            } => {
                return [CompactTrigger::Reactive, CompactTrigger::Auto]
                    .iter()
                    .any(|trigger| self.matcher.is_match(trigger.as_str()));
            },
            HookPayload::BeforeCompaction { trigger, .. } => trigger.as_str(),
            _ => return true,
        };
        self.matcher.is_match(subject)
    }
}

#[async_trait]
impl HookHandler for MatchedHook {
    fn name(&self) -> &str {
        self.inner.name()
    }

    fn events(&self) -> &[HookEvent] {
        self.inner.events()
    }

    async fn handle(
        &self,
        event: HookEvent,
        payload: &HookPayload,
    ) -> antre_common::Result<HookAction> {
        if !self.applies(payload) {
            return Ok(HookAction::Continue);
        }
        self.inner.handle(event, payload).await
    }

    fn broken_reason(&self) -> Option<String> {
        self.inner.broken_reason()
    }
}

/// Claude Code anchors the matcher to the whole tool name.
fn compile_matcher(matcher: &str) -> Result<regex::Regex, regex::Error> {
    regex::Regex::new(&format!("^(?:{matcher})$"))
}

fn plugin_env(plugin_root: &Path, plugin_data: &Path) -> HashMap<String, String> {
    HashMap::from([
        (
            "CLAUDE_PLUGIN_ROOT".to_string(),
            plugin_root.display().to_string(),
        ),
        (
            "CLAUDE_PLUGIN_DATA".to_string(),
            plugin_data.display().to_string(),
        ),
    ])
}

/// The handler for one plugin hook, or `None` when its matcher is invalid.
pub(crate) fn plugin_hook_handler(
    name: String,
    hook: &PluginHook,
    plugin_root: &Path,
    plugin_data: &Path,
) -> Option<Arc<dyn HookHandler>> {
    let env = plugin_env(plugin_root, plugin_data);
    let shell = ShellHookHandler::new(
        name.clone(),
        hook.command.clone(),
        vec![hook.event],
        Duration::from_secs(hook.timeout_secs.unwrap_or(DEFAULT_TIMEOUT_SECS)),
        env,
        None,
    );
    match hook.matcher.as_deref() {
        None => Some(Arc::new(shell)),
        Some(matcher) => match compile_matcher(matcher) {
            Ok(matcher) => Some(Arc::new(MatchedHook {
                inner: shell,
                matcher,
            })),
            Err(error) => {
                warn!(hook = %name, %error, "plugin hook matcher is not a valid regex; skipped");
                None
            },
        },
    }
}

/// Hook name shown on the Hooks page: `claude-plugin.guard/PreToolUse#1`.
fn hook_name(id: &ModId, hook: &PluginHook, index: usize) -> String {
    format!("{id}/{}#{}", hook.event, index + 1)
}

/// Handlers and listing rows for the hooks of every enabled plugin.
pub(crate) fn plugin_hooks(
    disabled: &HashSet<String>,
) -> Vec<(
    Option<Arc<dyn HookHandler>>,
    crate::state::DiscoveredHookInfo,
)> {
    let Some(service) = crate::mods::service() else {
        return Vec::new();
    };
    let data_root = antre_config::data_dir().join("mods").join("plugin-data");
    let mut hooks = Vec::new();
    for (id, root, plugin) in service.enabled_claude_plugins() {
        let data_dir = data_root.join(id.to_string());
        if let Err(error) = std::fs::create_dir_all(&data_dir) {
            warn!(mod_id = %id, %error, "cannot create plugin data directory");
        }
        for (index, hook) in plugin.hooks.iter().enumerate() {
            let name = hook_name(&id, hook, index);
            let missing_files: Vec<String> =
                missing_command_file(&hook.command, None, &plugin_env(&root, &data_dir))
                    .into_iter()
                    .collect();
            if !missing_files.is_empty() {
                warn!(
                    hook = %name,
                    missing = ?missing_files,
                    "plugin hook command runs a script that does not exist; not loading it"
                );
            }
            let enabled = !disabled.contains(&name) && missing_files.is_empty();
            let handler = enabled
                .then(|| plugin_hook_handler(name.clone(), hook, &root, &data_dir))
                .flatten();
            let mut info = hook_info(name, hook, &plugin, &root, enabled);
            info.eligible = missing_files.is_empty();
            info.missing_files = missing_files;
            hooks.push((handler, info));
        }
    }
    hooks
}

fn hook_info(
    name: String,
    hook: &PluginHook,
    plugin: &ClaudePlugin,
    root: &Path,
    enabled: bool,
) -> crate::state::DiscoveredHookInfo {
    let matcher = hook.matcher.as_deref().map_or_else(
        || "every tool".to_string(),
        |matcher| format!("`{matcher}`"),
    );
    let body = format!("Claude Code plugin hook; matcher: {matcher}.");
    crate::state::DiscoveredHookInfo {
        name,
        description: format!("From the Claude Code plugin {}", plugin.name),
        emoji: None,
        events: vec![hook.event.to_string()],
        command: Some(hook.command.clone()),
        timeout: hook.timeout_secs.unwrap_or(DEFAULT_TIMEOUT_SECS),
        priority: 0,
        source: "plugin".to_string(),
        source_path: root.display().to_string(),
        eligible: true,
        missing_os: false,
        missing_bins: Vec::new(),
        missing_env: Vec::new(),
        missing_files: Vec::new(),
        broken: None,
        enabled,
        body,
        call_count: 0,
        failure_count: 0,
        avg_latency_ms: 0,
        needs_approval: None,
    }
}

/// Agent presets of every enabled plugin, keyed `<plugin>:<agent>` as Claude
/// Code scopes plugin subagents.
pub(crate) fn plugin_agent_presets() -> HashMap<String, antre_config::schema::AgentPreset> {
    let Some(service) = crate::mods::service() else {
        return HashMap::new();
    };
    let mut presets = HashMap::new();
    for (id, root, plugin) in service.enabled_claude_plugins() {
        for agent in &plugin.agents {
            let Ok(content) = std::fs::read_to_string(root.join(&agent.path)) else {
                warn!(mod_id = %id, agent = %agent.name, "cannot read plugin agent");
                continue;
            };
            match antre_config::claude_agents::parse_claude_agent_md(&content) {
                Ok(Some((name, preset))) => {
                    presets.insert(format!("{}:{name}", plugin.name), preset);
                },
                Ok(None) => {},
                Err(error) => {
                    warn!(mod_id = %id, agent = %agent.name, %error, "skipped plugin agent")
                },
            }
        }
    }
    presets
}

/// Replace the plugin presets in `agents` with the current ones. Plugin
/// preset keys contain `:`, which no other preset source uses.
pub(crate) async fn sync_plugin_agents(
    agents: &tokio::sync::RwLock<antre_config::schema::AgentsConfig>,
) {
    let presets = plugin_agent_presets();
    let mut agents = agents.write().await;
    agents.presets.retain(|name, _| !name.contains(':'));
    agents.presets.extend(presets);
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, antre_common::hooks::SessionStartSource};

    fn hook(matcher: Option<&str>) -> PluginHook {
        PluginHook {
            event: HookEvent::BeforeToolCall,
            matcher: matcher.map(String::from),
            command: "exit 0".into(),
            timeout_secs: None,
        }
    }

    fn tool_call(tool_name: &str) -> HookPayload {
        HookPayload::BeforeToolCall {
            session_key: "s".into(),
            tool_name: tool_name.into(),
            arguments: serde_json::json!({}),
            channel: None,
        }
    }

    #[test]
    fn matchers_cover_the_whole_tool_name() {
        let matcher = compile_matcher("Write|Edit").unwrap();
        let shell = ShellHookHandler::new(
            "h",
            "exit 0",
            vec![HookEvent::BeforeToolCall],
            Duration::from_secs(1),
            HashMap::new(),
            None,
        );
        let hook = MatchedHook {
            inner: shell,
            matcher,
        };
        assert!(hook.applies(&tool_call("Write")));
        assert!(hook.applies(&tool_call("Edit")));
        assert!(!hook.applies(&tool_call("MultiEdit")));
        assert!(!hook.applies(&tool_call("exec")));
        assert!(hook.applies(&HookPayload::SessionEnd {
            session_key: "s".into(),
        }));
    }

    #[test]
    fn matchers_select_the_trigger_and_the_source() {
        let matched = |matcher: &str, payload: &HookPayload| {
            MatchedHook {
                inner: ShellHookHandler::new(
                    "h",
                    "exit 0",
                    vec![payload.event()],
                    Duration::from_secs(1),
                    HashMap::new(),
                    None,
                ),
                matcher: compile_matcher(matcher).unwrap(),
            }
            .applies(payload)
        };
        let start = |source| HookPayload::SessionStart {
            session_key: "s".into(),
            source,
            channel: None,
        };
        assert!(matched("startup", &start(SessionStartSource::Startup)));
        assert!(!matched("startup", &start(SessionStartSource::Compact)));
        assert!(matched(
            "startup|compact",
            &start(SessionStartSource::Compact)
        ));
        let compaction = |trigger| HookPayload::BeforeCompaction {
            session_key: "s".into(),
            message_count: 1,
            trigger,
            custom_instructions: String::new(),
        };
        assert!(matched("manual", &compaction(CompactTrigger::Manual)));
        assert!(!matched("auto", &compaction(CompactTrigger::Manual)));
        assert!(matched("auto", &compaction(CompactTrigger::Auto)));
        assert!(matched("auto", &compaction(CompactTrigger::Reactive)));
        assert!(matched("reactive", &compaction(CompactTrigger::Reactive)));
        assert!(!matched("reactive", &compaction(CompactTrigger::Auto)));
    }

    #[test]
    fn invalid_matchers_skip_the_hook() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(
            plugin_hook_handler("bad".into(), &hook(Some("(")), tmp.path(), tmp.path()).is_none()
        );
        let handler =
            plugin_hook_handler("ok".into(), &hook(None), tmp.path(), tmp.path()).unwrap();
        assert_eq!(handler.events(), &[HookEvent::BeforeToolCall]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn hooks_see_the_plugin_root_and_block_with_exit_2() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("plugin");
        let data = tmp.path().join("data");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(
            root.join("check.sh"),
            "#!/bin/sh\necho \"blocked by $(basename \"$CLAUDE_PLUGIN_ROOT\")\" >&2\nexit 2\n",
        )
        .unwrap();
        let mut blocking = hook(Some("Write"));
        blocking.command = "sh \"${CLAUDE_PLUGIN_ROOT}\"/check.sh".into();
        let handler = plugin_hook_handler("guard".into(), &blocking, &root, &data).unwrap();

        let action = handler
            .handle(HookEvent::BeforeToolCall, &tool_call("Write"))
            .await
            .unwrap();
        match action {
            HookAction::Block(reason) => assert!(reason.contains("blocked by plugin"), "{reason}"),
            other => panic!("expected a block, got {other:?}"),
        }
        let skipped = handler
            .handle(HookEvent::BeforeToolCall, &tool_call("Read"))
            .await
            .unwrap();
        assert!(matches!(skipped, HookAction::Continue));
    }
}
