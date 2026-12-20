//! What a config change needs: applied on the next request, or a restart.
//!
//! Most of Antre reads the config when it uses it (each chat turn, each tool
//! call), so a saved change applies to the next request without touching
//! runs in progress. Settings captured once at startup (listeners, provider
//! registry, channel accounts, sandbox router, MCP processes…) need a
//! restart. Paths not listed in [`LIVE_PATHS`] count as restart-required, so
//! an unknown setting is never reported as applied when it is not.

use serde::Serialize;

use crate::AntreConfig;

/// Settings read at use time. A path matches itself and everything below it.
pub const LIVE_PATHS: &[&str] = &[
    "agents",
    "chat",
    "goals",
    "identity",
    "memory.agent_write_mode",
    "memory.citations",
    "memory.disable_rag",
    "memory.llm_reranking",
    "memory.style",
    "mcp.request_timeout_secs",
    "modes",
    "openai_api",
    "phone",
    "server.update_releases_url",
    "skills.disabled_bundled_categories",
    "skills.disabled_bundled_skills",
    "tools.agent_auto_continue_min_tool_calls",
    "tools.agent_loop_detector_strip_tools_on_second_fire",
    "tools.agent_loop_detector_window",
    "tools.agent_max_auto_continues",
    "tools.agent_max_iterations",
    "tools.agent_turn_stagnation_similarity_percent",
    "tools.agent_turn_stagnation_window",
    "tools.compaction_min_iterations",
    "tools.max_tool_result_bytes",
    "tools.policy",
    "tools.registry_mode",
    "user",
    "voice",
];

/// Changed settings, split by whether they apply without a restart.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReloadPlan {
    /// Dotted paths that apply on the next request.
    pub applied: Vec<String>,
    /// Dotted paths that need a restart.
    pub restart_required: Vec<String>,
}

impl ReloadPlan {
    #[must_use]
    pub fn needs_restart(&self) -> bool {
        !self.restart_required.is_empty()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.applied.is_empty() && self.restart_required.is_empty()
    }

    /// Whether `path` (or anything below it) changed.
    #[must_use]
    pub fn touches(&self, path: &str) -> bool {
        self.applied
            .iter()
            .chain(&self.restart_required)
            .any(|changed| covers(path, changed) || covers(changed, path))
    }
}

/// Compare two configs and classify every changed setting.
#[must_use]
pub fn plan(old: &AntreConfig, new: &AntreConfig) -> ReloadPlan {
    let (Ok(old), Ok(new)) = (serde_json::to_value(old), serde_json::to_value(new)) else {
        return ReloadPlan {
            applied: Vec::new(),
            restart_required: vec!["(unreadable config)".into()],
        };
    };
    let mut changed = Vec::new();
    diff(&old, &new, String::new(), &mut changed);
    let mut plan = ReloadPlan::default();
    for path in changed {
        if is_live(&path) {
            plan.applied.push(path);
        } else {
            plan.restart_required.push(path);
        }
    }
    plan
}

/// Whether a dotted path applies without a restart.
#[must_use]
pub fn is_live(path: &str) -> bool {
    LIVE_PATHS.iter().any(|live| covers(live, path))
}

/// `prefix` equals `path` or is one of its parent tables.
fn covers(prefix: &str, path: &str) -> bool {
    path == prefix
        || path
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.starts_with('.'))
}

/// Leaf paths that differ. Arrays and scalars are leaves; a table present on
/// one side only reports its own path.
fn diff(old: &serde_json::Value, new: &serde_json::Value, path: String, out: &mut Vec<String>) {
    use serde_json::Value;
    match (old, new) {
        (Value::Object(old), Value::Object(new)) => {
            let mut keys: Vec<&String> = old.keys().chain(new.keys()).collect();
            keys.sort();
            keys.dedup();
            for key in keys {
                let child = if path.is_empty() {
                    key.clone()
                } else {
                    format!("{path}.{key}")
                };
                match (old.get(key), new.get(key)) {
                    (Some(a), Some(b)) => diff(a, b, child, out),
                    _ => out.push(child),
                }
            }
        },
        (a, b) if a != b => out.push(path),
        _ => {},
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn unchanged_config_has_an_empty_plan() {
        let config = AntreConfig::default();
        let plan = plan(&config, &config.clone());
        assert!(plan.is_empty());
        assert!(!plan.needs_restart());
    }

    #[test]
    fn live_and_restart_settings_are_split() {
        let old = AntreConfig::default();
        let mut new = old.clone();
        new.chat.message_queue_mode = match old.chat.message_queue_mode {
            crate::MessageQueueMode::Collect => crate::MessageQueueMode::Followup,
            _ => crate::MessageQueueMode::Collect,
        };
        new.tools.agent_max_iterations = Some(40);
        new.server.port = old.server.port.wrapping_add(1);

        let plan = plan(&old, &new);
        assert_eq!(plan.applied, vec![
            "chat.message_queue_mode",
            "tools.agent_max_iterations"
        ]);
        assert_eq!(plan.restart_required, vec!["server.port"]);
        assert!(plan.needs_restart());
        assert!(plan.touches("server"));
        assert!(plan.touches("chat.message_queue_mode"));
        assert!(!plan.touches("mcp"));
    }

    #[test]
    fn prefixes_match_whole_segments_only() {
        assert!(is_live("chat"));
        assert!(is_live("chat.compaction.mode"));
        assert!(!is_live("chatter"));
        assert!(!is_live("tools.exec.default_timeout_secs"));
        assert!(is_live("tools.policy.allow"));
        assert!(!is_live("server.port"));
    }

    #[test]
    fn added_tables_report_their_path() {
        let mut out = Vec::new();
        diff(
            &serde_json::json!({"a": {"b": 1}}),
            &serde_json::json!({"a": {"b": 1, "c": {"d": 2}}, "e": [1]}),
            String::new(),
            &mut out,
        );
        assert_eq!(out, vec!["a.c", "e"]);
    }
}
