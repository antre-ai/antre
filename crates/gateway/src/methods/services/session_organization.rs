//! Session list organization (groups, pins) and the sessions the agent
//! proposes with `propose_session`.

use super::*;

fn str_param<'a>(ctx: &'a MethodContext, name: &str) -> Result<&'a str, ErrorShape> {
    ctx.params
        .get(name)
        .and_then(|v| v.as_str())
        .ok_or_else(|| ErrorShape::new(error_codes::INVALID_REQUEST, format!("missing '{name}'")))
}

fn groups(ctx: &MethodContext) -> Result<antre_sessions::groups::SessionGroupStore, ErrorShape> {
    ctx.state
        .services
        .session_metadata
        .as_ref()
        .map(|metadata| metadata.groups())
        .ok_or_else(|| {
            ErrorShape::new(
                error_codes::UNAVAILABLE,
                "session organization is not available",
            )
        })
}

fn invalid(error: impl std::fmt::Display) -> ErrorShape {
    ErrorShape::new(error_codes::INVALID_REQUEST, error.to_string())
}

/// Other open pages reload the list's organization.
async fn changed(ctx: &MethodContext) {
    broadcast(
        &ctx.state,
        "session",
        serde_json::json!({ "kind": "organizationChanged" }),
        BroadcastOpts {
            drop_if_slow: true,
            ..Default::default()
        },
    )
    .await;
}

async fn organization(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let organization = groups(&ctx)?.organization().await.map_err(invalid)?;
    serde_json::to_value(organization).map_err(invalid)
}

async fn create_group(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let group = groups(&ctx)?
        .create(str_param(&ctx, "name")?)
        .await
        .map_err(invalid)?;
    changed(&ctx).await;
    serde_json::to_value(group).map_err(invalid)
}

async fn rename_group(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    groups(&ctx)?
        .rename(str_param(&ctx, "id")?, str_param(&ctx, "name")?)
        .await
        .map_err(invalid)?;
    changed(&ctx).await;
    Ok(serde_json::json!({ "ok": true }))
}

async fn reorder_group(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let position = ctx
        .params
        .get("position")
        .and_then(|v| v.as_u64())
        .and_then(|v| usize::try_from(v).ok())
        .ok_or_else(|| invalid("missing 'position'"))?;
    groups(&ctx)?
        .reorder(str_param(&ctx, "id")?, position)
        .await
        .map_err(invalid)?;
    changed(&ctx).await;
    Ok(serde_json::json!({ "ok": true }))
}

async fn delete_group(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    groups(&ctx)?
        .delete(str_param(&ctx, "id")?)
        .await
        .map_err(invalid)?;
    changed(&ctx).await;
    Ok(serde_json::json!({ "ok": true }))
}

async fn move_session(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let group_id = ctx.params.get("groupId").and_then(|v| v.as_str());
    groups(&ctx)?
        .move_session(str_param(&ctx, "key")?, group_id)
        .await
        .map_err(invalid)?;
    changed(&ctx).await;
    Ok(serde_json::json!({ "ok": true }))
}

async fn pin_session(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let pinned = ctx
        .params
        .get("pinned")
        .and_then(|v| v.as_bool())
        .ok_or_else(|| invalid("missing 'pinned'"))?;
    groups(&ctx)?
        .set_pinned(str_param(&ctx, "key")?, pinned)
        .await
        .map_err(invalid)?;
    changed(&ctx).await;
    Ok(serde_json::json!({ "ok": true }))
}

async fn proposals(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    ctx.state
        .services
        .session
        .proposals(ctx.params.clone())
        .await
        .map_err(ErrorShape::from)
}

/// Start the proposed session and send it the proposal's brief, unless it
/// was started before.
async fn start_proposal(ctx: MethodContext) -> Result<serde_json::Value, ErrorShape> {
    let started = ctx
        .state
        .services
        .session
        .start_proposal(ctx.params.clone())
        .await
        .map_err(ErrorShape::from)?;
    if started.get("created").and_then(|v| v.as_bool()) == Some(true)
        && let (Some(session_key), Some(brief)) = (
            started.get("sessionKey").and_then(|v| v.as_str()),
            started.get("brief").and_then(|v| v.as_str()),
        )
    {
        ctx.state
            .chat()
            .send(serde_json::json!({ "text": brief, "sessionKey": session_key }))
            .await
            .map_err(ErrorShape::from)?;
        changed(&ctx).await;
    }
    Ok(started)
}

pub(super) fn register(reg: &mut MethodRegistry) {
    reg.register(
        "sessions.organization",
        Box::new(|ctx| Box::pin(organization(ctx))),
    );
    reg.register(
        "sessions.groups.create",
        Box::new(|ctx| Box::pin(create_group(ctx))),
    );
    reg.register(
        "sessions.groups.rename",
        Box::new(|ctx| Box::pin(rename_group(ctx))),
    );
    reg.register(
        "sessions.groups.reorder",
        Box::new(|ctx| Box::pin(reorder_group(ctx))),
    );
    reg.register(
        "sessions.groups.delete",
        Box::new(|ctx| Box::pin(delete_group(ctx))),
    );
    reg.register("sessions.move", Box::new(|ctx| Box::pin(move_session(ctx))));
    reg.register("sessions.pin", Box::new(|ctx| Box::pin(pin_session(ctx))));
    reg.register(
        "sessions.proposals",
        Box::new(|ctx| Box::pin(proposals(ctx))),
    );
    reg.register(
        "sessions.start_proposal",
        Box::new(|ctx| Box::pin(start_proposal(ctx))),
    );
}
