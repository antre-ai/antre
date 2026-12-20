//! Every method has a scope: the scope tables and the registry agree, in the
//! feature set the tests are built with.

use super::{
    APPROVAL_METHODS, MCP_FEATURE_READ_METHODS, MCP_FEATURE_WRITE_METHODS, MethodRegistry,
    NODE_METHODS, PAIRING_METHODS, READ_METHODS, WRITE_METHODS, authorize_method,
};

/// Registered methods that are in no scope table, so that only
/// `operator.admin` may call them.
const ADMIN_ONLY_METHODS: &[&str] = &[
    "channels.logout",
    "channels.oauth_complete",
    "channels.oauth_start",
    "chat.inject",
    "chat.peek",
    "claude.detect",
    "claude.import",
    "codex.detect",
    "codex.import",
    "config.apply",
    "config.get",
    "config.patch",
    "config.reload",
    "config.schema",
    "config.set",
    #[cfg(feature = "connectors")]
    "connectors.accounts.add",
    #[cfg(feature = "connectors")]
    "connectors.accounts.test",
    #[cfg(feature = "connectors")]
    "connectors.accounts.update",
    #[cfg(feature = "connectors")]
    "connectors.datasets.add",
    #[cfg(feature = "connectors")]
    "connectors.datasets.compile",
    #[cfg(feature = "connectors")]
    "connectors.datasets.sync",
    #[cfg(feature = "connectors")]
    "connectors.datasets.update",
    "exec.allowlist.list",
    "exec.allowlist.remove",
    "exec.approvals.get",
    "exec.approvals.node.get",
    "exec.approvals.node.set",
    "exec.approvals.set",
    "external_agents.custom.remove",
    "external_agents.custom.save",
    "git.discard",
    "git.pr.create",
    "git.push",
    "git.worktree.remove",
    "hermes.detect",
    "hermes.import",
    "models.disable",
    "models.enable",
    #[cfg(feature = "mods")]
    "mods.disable",
    #[cfg(feature = "mods")]
    "mods.enable",
    #[cfg(feature = "mods")]
    "mods.grant",
    #[cfg(feature = "mods")]
    "mods.install",
    #[cfg(feature = "mods")]
    "mods.registry.install",
    #[cfg(feature = "mods")]
    "mods.revoke",
    #[cfg(feature = "mods")]
    "mods.settings.set",
    #[cfg(feature = "mods")]
    "mods.uninstall",
    #[cfg(feature = "mods")]
    "mods.update",
    "node.invoke",
    "providers.local.load",
    "providers.local.model_states",
    "providers.local.remove_model",
    "providers.local.unload",
    "sessions.compact",
    "sessions.delete",
    "sessions.generate_title",
    "sessions.patch",
    "sessions.reset",
    "sessions.resolve",
    "set-heartbeats",
    "skills.skill.detail",
    "skills.update",
    "system-event",
    "wizard.cancel",
    "wizard.next",
    "wizard.start",
    "wizard.status",
];

fn scope_tables() -> Vec<&'static str> {
    [
        NODE_METHODS,
        READ_METHODS,
        WRITE_METHODS,
        APPROVAL_METHODS,
        PAIRING_METHODS,
        MCP_FEATURE_READ_METHODS,
        MCP_FEATURE_WRITE_METHODS,
    ]
    .into_iter()
    .flatten()
    .copied()
    .collect()
}

#[test]
fn every_method_of_the_scope_tables_has_a_handler() {
    let registered = MethodRegistry::new().method_names();
    let missing: Vec<_> = scope_tables()
        .into_iter()
        .filter(|method| !registered.iter().any(|name| name == method))
        .collect();
    assert!(missing.is_empty(), "no handler for {missing:?}");
}

#[test]
fn every_handler_is_in_a_scope_table_or_admin_only() {
    let tables = scope_tables();
    let unlisted: Vec<_> = MethodRegistry::new()
        .method_names()
        .into_iter()
        .filter(|method| {
            !tables.contains(&method.as_str()) && !ADMIN_ONLY_METHODS.contains(&method.as_str())
        })
        .collect();
    assert!(
        unlisted.is_empty(),
        "no scope for {unlisted:?}: add them to a scope table, or to ADMIN_ONLY_METHODS"
    );
}

#[test]
fn admin_only_methods_have_a_handler_and_need_admin() {
    let tables = scope_tables();
    let registered = MethodRegistry::new().method_names();
    let every_other_scope: Vec<String> = [
        "operator.read",
        "operator.write",
        "operator.approvals",
        "operator.pairing",
    ]
    .map(String::from)
    .to_vec();
    for method in ADMIN_ONLY_METHODS {
        assert!(
            registered.iter().any(|name| name == method),
            "no handler for {method}"
        );
        assert!(!tables.contains(method), "{method} is in a scope table");
        assert_eq!(
            authorize_method(method, "operator", &every_other_scope).map(|error| error.message),
            Some("missing scope: operator.admin".to_string()),
            "{method}"
        );
    }
}

#[test]
fn agents_list_is_a_read_in_every_build() {
    let read = vec!["operator.read".to_string()];
    assert!(authorize_method("agents.list", "operator", &read).is_none());
}
