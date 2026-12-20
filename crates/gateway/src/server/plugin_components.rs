//! MCP servers, skills and output styles of enabled Claude Code plugin mods.
//!
//! They follow the plugin's grant: added when a granted plugin is enabled,
//! removed when it is disabled, revoked or uninstalled. MCP servers run as
//! managed servers: listed by `mcp.list`, never written to `mcp-servers.toml`.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
};

use {
    antre_mcp::{McpServerConfig, TransportType as McpTransportType},
    antre_mods::{
        claude_plugin::{ClaudePlugin, McpTransport, PLUGIN_PUBLISHER, PluginMcpServer},
        service::ModService,
    },
    secrecy::SecretString,
    tracing::{info, warn},
};

/// The MCP service, set once at startup.
static MCP: OnceLock<Arc<crate::mcp_service::LiveMcpService>> = OnceLock::new();

/// Plugin MCP servers this process started, with the plugin copy each runs
/// from: a new copy (an update) restarts the server.
static RUNNING: Mutex<BTreeMap<String, PathBuf>> = Mutex::new(BTreeMap::new());

pub(crate) fn attach_mcp(mcp: Arc<crate::mcp_service::LiveMcpService>) {
    let _ = MCP.set(mcp);
}

/// `plugin_<plugin>_<server>`, as Claude Code names plugin MCP servers, kept
/// to the characters MCP tool names allow.
pub(crate) fn server_name(plugin: &str, server: &str) -> String {
    format!("plugin_{plugin}_{server}")
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

/// The MCP configuration of a plugin server. Stdio servers already run
/// programs (`exec`), so their values see the process environment like in
/// Claude Code; an HTTP server only gets the plugin paths, so a plugin with
/// `net:<host>` cannot send the host's secrets there through `${VAR}`.
pub(crate) fn server_config(
    server: &PluginMcpServer,
    plugin_root: &Path,
    plugin_data: &Path,
) -> McpServerConfig {
    let paths = HashMap::from([
        (
            "CLAUDE_PLUGIN_ROOT".to_string(),
            plugin_root.display().to_string(),
        ),
        (
            "CLAUDE_PLUGIN_DATA".to_string(),
            plugin_data.display().to_string(),
        ),
    ]);
    match &server.transport {
        McpTransport::Stdio { command, args, env } => {
            let expand =
                |value: &str| antre_config::env_subst::substitute_env_with_overrides(value, &paths);
            let mut env: HashMap<String, SecretString> = env
                .iter()
                .map(|(key, value)| (key.clone(), SecretString::from(expand(value))))
                .collect();
            for (key, value) in &paths {
                env.entry(key.clone())
                    .or_insert_with(|| SecretString::from(value.clone()));
            }
            McpServerConfig {
                command: expand(command),
                args: args.iter().map(|arg| expand(arg)).collect(),
                env,
                display_name: Some(server.name.clone()),
                ..Default::default()
            }
        },
        McpTransport::Http { url, sse, headers } => {
            let expand =
                |value: &str| antre_config::env_subst::substitute_env_placeholders(value, &paths);
            McpServerConfig {
                transport: if *sse {
                    McpTransportType::Sse
                } else {
                    McpTransportType::StreamableHttp
                },
                url: Some(SecretString::from(expand(url))),
                headers: headers
                    .iter()
                    .map(|(key, value)| (key.clone(), SecretString::from(expand(value))))
                    .collect(),
                display_name: Some(server.name.clone()),
                ..Default::default()
            }
        },
    }
}

/// What every enabled plugin contributes, as plain data.
#[derive(Debug, Default)]
pub(crate) struct PluginComponents {
    pub skill_dirs: Vec<PathBuf>,
    pub styles: Vec<(String, PathBuf)>,
    /// Server name → (config, plugin copy it runs from).
    pub mcp_servers: BTreeMap<String, (McpServerConfig, PathBuf)>,
}

/// An enabled plugin, with what the user chose for it.
pub(crate) struct EnabledPlugin {
    pub root: PathBuf,
    pub plugin: ClaudePlugin,
    /// Its MCP servers the user turned off.
    pub disabled_mcp_servers: BTreeSet<String>,
}

fn enabled_plugins(service: &ModService) -> Vec<EnabledPlugin> {
    service
        .enabled_claude_plugins()
        .into_iter()
        .map(|(id, root, plugin)| EnabledPlugin {
            disabled_mcp_servers: service.disabled_mcp_servers(&id),
            root,
            plugin,
        })
        .collect()
}

/// Keep whether the managed MCP server `name` is on, for the next start.
pub(crate) fn remember_mcp_server(
    service: &ModService,
    name: &str,
    enabled: bool,
) -> antre_mods::Result<()> {
    for (id, _, plugin) in service.enabled_claude_plugins() {
        for server in &plugin.mcp_servers {
            if server_name(&plugin.name, &server.name) == name {
                service.set_mcp_server_enabled(&id, &server.name, enabled)?;
            }
        }
    }
    Ok(())
}

pub(crate) fn collect(plugins: &[EnabledPlugin], data_root: &Path) -> PluginComponents {
    let mut components = PluginComponents::default();
    for EnabledPlugin {
        root,
        plugin,
        disabled_mcp_servers,
    } in plugins
    {
        // Same folder as the plugin's hooks get: one per mod id.
        let data_dir = data_root.join(format!("{PLUGIN_PUBLISHER}.{}", plugin.name));
        components
            .skill_dirs
            .extend(plugin.skills.iter().map(|skill| root.join(&skill.path)));
        components.styles.extend(
            plugin
                .output_styles
                .iter()
                .map(|style| (plugin.name.clone(), root.join(&style.path))),
        );
        for server in &plugin.mcp_servers {
            components.mcp_servers.insert(
                server_name(&plugin.name, &server.name),
                (
                    McpServerConfig {
                        enabled: !disabled_mcp_servers.contains(&server.name),
                        ..server_config(server, root, &data_dir)
                    },
                    root.clone(),
                ),
            );
        }
    }
    components
}

/// Bring skills, output styles and MCP servers in line with the enabled,
/// granted plugin mods.
pub(crate) async fn sync() {
    let plugins = crate::mods::service()
        .map(|service| enabled_plugins(&service))
        .unwrap_or_default();
    let data_root = antre_config::data_dir().join("mods").join("plugin-data");
    let components = collect(&plugins, &data_root);

    antre_skills::discover::set_plugin_skill_dirs(components.skill_dirs);
    antre_config::output_styles::set_plugin_styles(components.styles);

    let Some(mcp) = MCP.get() else {
        return;
    };
    let manager = mcp.manager();
    let (stop, start) = {
        let running = RUNNING.lock().unwrap_or_else(|error| error.into_inner());
        let stop: Vec<String> = running
            .iter()
            .filter(|(name, root)| {
                components
                    .mcp_servers
                    .get(*name)
                    .is_none_or(|(_, want)| want != *root)
            })
            .map(|(name, _)| name.clone())
            .collect();
        let start: Vec<(String, McpServerConfig, PathBuf)> = components
            .mcp_servers
            .into_iter()
            .filter(|(name, (_, root))| running.get(name) != Some(root))
            .map(|(name, (config, root))| (name, config, root))
            .collect();
        (stop, start)
    };
    for name in &stop {
        manager.stop_managed(name).await;
        RUNNING
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(name);
        info!(server = %name, "stopped plugin MCP server");
    }
    for (name, config, root) in start {
        if let Some(data) = config
            .env
            .get("CLAUDE_PLUGIN_DATA")
            .map(|value| PathBuf::from(secrecy::ExposeSecret::expose_secret(value)))
            && let Err(error) = std::fs::create_dir_all(&data)
        {
            warn!(server = %name, %error, "cannot create plugin data directory");
        }
        let enabled = config.enabled;
        match manager.start_managed(&name, config).await {
            Ok(()) => {
                RUNNING
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .insert(name.clone(), root);
                if enabled {
                    info!(server = %name, "started plugin MCP server");
                }
            },
            Err(error) => warn!(server = %name, %error, "plugin MCP server failed to start"),
        }
    }
    mcp.sync_tools_if_ready().await;
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, antre_mods::claude_plugin::PluginFile, secrecy::ExposeSecret};

    fn plugin(servers: Vec<PluginMcpServer>) -> ClaudePlugin {
        ClaudePlugin {
            name: "deploy-tools".into(),
            version: None,
            description: String::new(),
            author: None,
            license: None,
            commands: Vec::new(),
            agents: Vec::new(),
            skills: vec![PluginFile {
                name: "release".into(),
                path: "skills/release".into(),
            }],
            output_styles: vec![PluginFile {
                name: "terse".into(),
                path: "output-styles/terse.md".into(),
            }],
            hooks: Vec::new(),
            mcp_servers: servers,
            skipped: Vec::new(),
        }
    }

    fn stdio() -> PluginMcpServer {
        PluginMcpServer {
            name: "db".into(),
            transport: McpTransport::Stdio {
                command: "${CLAUDE_PLUGIN_ROOT}/bin/db".into(),
                args: vec!["--data".into(), "${CLAUDE_PLUGIN_DATA}".into()],
                env: BTreeMap::from([("MODE".into(), "ro".into())]),
            },
        }
    }

    fn http(sse: bool) -> PluginMcpServer {
        PluginMcpServer {
            name: "docs.v2".into(),
            transport: McpTransport::Http {
                url: "https://mcp.example.com/${CLAUDE_PLUGIN_DATA}".into(),
                sse,
                headers: BTreeMap::from([("X-Key".into(), "${HOME}".into())]),
            },
        }
    }

    #[test]
    fn server_names_follow_claude_code_and_stay_tool_safe() {
        assert_eq!(server_name("deploy-tools", "db"), "plugin_deploy-tools_db");
        assert_eq!(server_name("p", "docs.v2"), "plugin_p_docs_v2");
    }

    #[test]
    fn stdio_servers_get_plugin_paths_and_environment() {
        let config = server_config(&stdio(), Path::new("/store/abc"), Path::new("/data/p"));
        assert_eq!(config.command, "/store/abc/bin/db");
        assert_eq!(config.args, vec!["--data", "/data/p"]);
        assert_eq!(config.transport, McpTransportType::Stdio);
        assert_eq!(config.env["MODE"].expose_secret(), "ro");
        assert_eq!(
            config.env["CLAUDE_PLUGIN_ROOT"].expose_secret(),
            "/store/abc"
        );
        assert_eq!(config.env["CLAUDE_PLUGIN_DATA"].expose_secret(), "/data/p");
    }

    #[test]
    fn http_servers_never_read_the_host_environment() {
        let config = server_config(&http(false), Path::new("/store/abc"), Path::new("/data/p"));
        assert_eq!(config.transport, McpTransportType::StreamableHttp);
        assert_eq!(
            config.url.as_ref().unwrap().expose_secret(),
            "https://mcp.example.com//data/p"
        );
        assert_eq!(config.headers["X-Key"].expose_secret(), "${HOME}");
        let sse = server_config(&http(true), Path::new("/s"), Path::new("/d"));
        assert_eq!(sse.transport, McpTransportType::Sse);
    }

    #[test]
    fn collect_gathers_every_plugin_component() {
        let root = PathBuf::from("/store/abc");
        let components = collect(
            &[EnabledPlugin {
                root: root.clone(),
                plugin: plugin(vec![stdio(), http(false)]),
                disabled_mcp_servers: BTreeSet::from(["docs.v2".to_string()]),
            }],
            Path::new("/data"),
        );
        assert_eq!(components.skill_dirs, vec![root.join("skills/release")]);
        assert_eq!(components.styles, vec![(
            "deploy-tools".to_string(),
            root.join("output-styles/terse.md")
        )]);
        let names: Vec<&String> = components.mcp_servers.keys().collect();
        assert_eq!(names, vec![
            "plugin_deploy-tools_db",
            "plugin_deploy-tools_docs_v2"
        ]);
        let (db, from) = &components.mcp_servers["plugin_deploy-tools_db"];
        assert_eq!(from, &root);
        assert_eq!(db.args, vec!["--data", "/data/claude-plugin.deploy-tools"]);
        assert!(db.enabled);
        assert!(
            !components.mcp_servers["plugin_deploy-tools_docs_v2"]
                .0
                .enabled
        );
    }

    #[test]
    fn a_server_turned_off_stays_off_after_a_restart() {
        use antre_mods::{ConsentState, InstallMode, ModId, service::ModsSettings};

        let dir = tempfile::tempdir().unwrap();
        let package = dir.path().join("package");
        std::fs::create_dir_all(package.join(".claude-plugin")).unwrap();
        std::fs::write(
            package.join(".claude-plugin/plugin.json"),
            r#"{"name": "tools", "version": "1.0.0", "description": "Tools"}"#,
        )
        .unwrap();
        std::fs::write(
            package.join(".mcp.json"),
            r#"{"mcpServers": {"db.main": {"command": "db"}, "docs": {"command": "docs"}}}"#,
        )
        .unwrap();
        let open = || ModService::open(ModsSettings::new(dir.path().join("mods"))).unwrap();
        let enabled = |service: &ModService| -> Vec<bool> {
            collect(&enabled_plugins(service), Path::new("/data"))
                .mcp_servers
                .values()
                .map(|(config, _)| config.enabled)
                .collect()
        };

        let service = open();
        let id = ModId::parse("claude-plugin.tools").unwrap();
        service.install_local(&package).unwrap();
        let ConsentState::Pending { consent_hash, .. } = service.get(&id).unwrap().consent else {
            panic!("a new plugin waits for consent");
        };
        service
            .grant(&id, consent_hash.as_str(), InstallMode::Interactive)
            .unwrap();
        service.enable(&id).unwrap();
        assert_eq!(enabled(&service), vec![true, true]);

        remember_mcp_server(&service, "plugin_tools_db_main", false).unwrap();
        remember_mcp_server(&service, "someone-else", false).unwrap();
        drop(service);
        let service = open();
        assert_eq!(enabled(&service), vec![false, true]);

        remember_mcp_server(&service, "plugin_tools_db_main", true).unwrap();
        assert_eq!(enabled(&open()), vec![true, true]);
    }
}
