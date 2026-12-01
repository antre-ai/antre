//! `commands.*`: custom slash commands from the session project's
//! `.antre/commands` and `.claude/commands`, Antre's `commands/` and
//! `~/.claude/commands`.

use std::path::PathBuf;

use antre_skills::commands::{self, CommandSource};

use super::*;

/// The directory the session works in, when it is bound to a project.
async fn session_project_root(ctx: &MethodContext, session_key: &str) -> Option<PathBuf> {
    let project_id = ctx
        .state
        .services
        .session_metadata
        .as_ref()?
        .get(session_key)
        .await?
        .project_id?;
    let project = ctx
        .state
        .services
        .project
        .get(serde_json::json!({ "id": project_id }))
        .await
        .ok()?;
    let directory = PathBuf::from(project.get("directory")?.as_str()?);
    Some(crate::project::session_root(&directory, Some(session_key)))
}

async fn command_dirs(ctx: &MethodContext) -> Vec<(PathBuf, CommandSource)> {
    let session_key = match ctx
        .params
        .get("sessionKey")
        .and_then(|value| value.as_str())
        .filter(|key| !key.is_empty())
    {
        Some(key) => Some(key.to_string()),
        None => active_session_key_for_ctx(ctx).await,
    };
    let root = match session_key {
        Some(key) => session_project_root(ctx, &key).await,
        None => None,
    };
    commands::command_dirs(root.as_deref())
}

/// Commands of enabled Claude Code plugin mods, named `<plugin>:<command>`.
/// They come after every directory, so a project or user command of the same
/// name wins.
#[cfg(feature = "mods")]
fn plugin_commands() -> Vec<commands::CustomCommand> {
    let Some(service) = crate::mods::service() else {
        return Vec::new();
    };
    service
        .enabled_claude_plugins()
        .into_iter()
        .flat_map(|(_, root, plugin)| {
            plugin
                .commands
                .iter()
                .filter_map(|file| {
                    let content = std::fs::read_to_string(root.join(&file.path)).ok()?;
                    let name = format!("{}:{}", plugin.name, file.name.replace('/', ":"));
                    Some(commands::parse_command(
                        name.to_lowercase(),
                        &content,
                        CommandSource::Plugin,
                    ))
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

#[cfg(not(feature = "mods"))]
fn plugin_commands() -> Vec<commands::CustomCommand> {
    Vec::new()
}

fn internal(error: impl std::fmt::Display) -> ErrorShape {
    ErrorShape::new(error_codes::INTERNAL, error.to_string())
}

pub(super) fn register(reg: &mut MethodRegistry) {
    reg.register(
        "commands.list",
        Box::new(|ctx| {
            Box::pin(async move {
                let dirs = command_dirs(&ctx).await;
                let commands = tokio::task::spawn_blocking(move || {
                    let mut found = commands::discover(&dirs);
                    for command in plugin_commands() {
                        if !found.iter().any(|existing| existing.name == command.name) {
                            found.push(command);
                        }
                    }
                    found.sort_by(|left, right| left.name.cmp(&right.name));
                    found
                })
                .await
                .map_err(internal)?;
                Ok(serde_json::json!({ "commands": commands }))
            })
        }),
    );
    reg.register(
        "commands.expand",
        Box::new(|ctx| {
            Box::pin(async move {
                let name = ctx
                    .params
                    .get("name")
                    .and_then(|value| value.as_str())
                    .map(|name| name.trim_start_matches('/').to_lowercase())
                    .filter(|name| !name.is_empty())
                    .ok_or_else(|| {
                        ErrorShape::new(error_codes::INVALID_REQUEST, "missing 'name' parameter")
                    })?;
                let arguments = ctx
                    .params
                    .get("arguments")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .to_string();
                let dirs = command_dirs(&ctx).await;
                let lookup = name.clone();
                let command = tokio::task::spawn_blocking(move || {
                    commands::find(&dirs, &lookup).or_else(|| {
                        plugin_commands()
                            .into_iter()
                            .find(|command| command.name == lookup)
                    })
                })
                .await
                .map_err(internal)?
                .ok_or_else(|| {
                    ErrorShape::new(
                        error_codes::INVALID_REQUEST,
                        format!("unknown command '/{name}'"),
                    )
                })?;
                Ok(serde_json::json!({
                    "name": command.name,
                    "prompt": commands::expand(&command.body, &arguments),
                    "model": command.model,
                    "allowedTools": command.allowed_tools,
                }))
            })
        }),
    );
}
