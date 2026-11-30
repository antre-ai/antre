//! RPCs of the Files (`workspace.*`) and Changes (`changes.*`) panes.

use {
    antre_tools::{checkpoints::CheckpointManager, fs::shared::FsPathPolicy},
    serde::Deserialize,
};

use {
    super::*,
    crate::side_panes::{changes, files, workspace},
};

/// Turns read to rebuild a session's changes.
const MAX_TURNS: usize = 10_000;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct PathParams {
    session_key: Option<String>,
    path: String,
}

pub(super) fn invalid(message: impl Into<String>) -> ErrorShape {
    ErrorShape::new(error_codes::INVALID_REQUEST, message.into())
}

fn parse(ctx: &MethodContext) -> Result<PathParams, ErrorShape> {
    serde_json::from_value(ctx.params.clone())
        .map_err(|error| invalid(format!("invalid params: {error}")))
}

pub(super) async fn session_key(
    ctx: &MethodContext,
    explicit: Option<String>,
) -> Result<String, ErrorShape> {
    if let Some(key) = explicit.filter(|key| !key.trim().is_empty()) {
        return Ok(key);
    }
    active_session_key_for_ctx(ctx)
        .await
        .ok_or_else(|| invalid("missing 'sessionKey' parameter"))
}

/// The session's root, canonical so the path policy compares like the fs
/// tools do; `None` when the session has no project and no configured root.
async fn canonical_root(ctx: &MethodContext, key: &str) -> Option<PathBuf> {
    let root = workspace::resolve_root(&ctx.state, key).await;
    let path = root.path()?.to_path_buf();
    tokio::task::spawn_blocking(move || path.canonicalize().ok())
        .await
        .ok()
        .flatten()
}

fn policy(ctx: &MethodContext) -> Result<FsPathPolicy, ErrorShape> {
    let config = ctx.state.config();
    FsPathPolicy::new(&config.tools.fs.allow_paths, &config.tools.fs.deny_paths)
        .map_err(|error| ErrorShape::new(error_codes::UNAVAILABLE, error))
}

fn no_root(key: &str) -> serde_json::Value {
    serde_json::json!({ "sessionKey": key, "root": null, "entries": [] })
}

fn files_error(error: files::PaneFilesError) -> ErrorShape {
    invalid(error.to_string())
}

async fn session_baselines(
    key: &str,
) -> Result<std::collections::BTreeMap<PathBuf, changes::Baseline>, ErrorShape> {
    let manager = CheckpointManager::new(antre_config::data_dir());
    let turns = manager
        .read_turns(MAX_TURNS, Some(key))
        .map_err(|error| ErrorShape::from(ServiceError::message(error)))?;
    Ok(changes::baselines(&manager, &turns).await)
}

pub(super) fn register(reg: &mut MethodRegistry) {
    reg.register(
        "workspace.list",
        Box::new(|ctx| {
            Box::pin(async move {
                let params = parse(&ctx)?;
                let key = session_key(&ctx, params.session_key.clone()).await?;
                let Some(root) = canonical_root(&ctx, &key).await else {
                    return Ok(no_root(&key));
                };
                let policy = policy(&ctx)?;
                let listed_root = root.clone();
                let entries = tokio::task::spawn_blocking(move || {
                    files::list(&listed_root, &policy, &params.path)
                })
                .await
                .map_err(|error| ErrorShape::from(ServiceError::message(error)))?
                .map_err(files_error)?;
                Ok(serde_json::json!({
                    "sessionKey": key,
                    "root": root,
                    "entries": entries,
                }))
            })
        }),
    );

    reg.register(
        "workspace.read",
        Box::new(|ctx| {
            Box::pin(async move {
                let params = parse(&ctx)?;
                let key = session_key(&ctx, params.session_key.clone()).await?;
                let root = canonical_root(&ctx, &key)
                    .await
                    .ok_or_else(|| invalid("this session has no workspace"))?;
                let policy = policy(&ctx)?;
                let content =
                    tokio::task::spawn_blocking(move || files::read(&root, &policy, &params.path))
                        .await
                        .map_err(|error| ErrorShape::from(ServiceError::message(error)))?
                        .map_err(files_error)?;
                serde_json::to_value(content)
                    .map_err(|error| ErrorShape::from(ServiceError::message(error)))
            })
        }),
    );

    reg.register(
        "changes.list",
        Box::new(|ctx| {
            Box::pin(async move {
                let params = parse(&ctx)?;
                let key = session_key(&ctx, params.session_key.clone()).await?;
                let root = canonical_root(&ctx, &key).await;
                let baselines = session_baselines(&key).await?;
                let files =
                    tokio::task::spawn_blocking(move || changes::list(root.as_deref(), &baselines))
                        .await
                        .map_err(|error| ErrorShape::from(ServiceError::message(error)))?;
                Ok(serde_json::json!({ "sessionKey": key, "files": files }))
            })
        }),
    );

    reg.register(
        "changes.diff",
        Box::new(|ctx| {
            Box::pin(async move {
                let params = parse(&ctx)?;
                let key = session_key(&ctx, params.session_key.clone()).await?;
                let root = canonical_root(&ctx, &key).await;
                let baselines = session_baselines(&key).await?;
                let absolute = PathBuf::from(&params.path);
                let diff = tokio::task::spawn_blocking(move || {
                    changes::diff(root.as_deref(), &baselines, &absolute)
                })
                .await
                .map_err(|error| ErrorShape::from(ServiceError::message(error)))?
                .ok_or_else(|| invalid("this file has no changes in this session"))?;
                serde_json::to_value(diff)
                    .map_err(|error| ErrorShape::from(ServiceError::message(error)))
            })
        }),
    );
}
