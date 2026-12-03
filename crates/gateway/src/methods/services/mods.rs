//! `mods.*` RPC methods. `mods.list`, `mods.get`, `mods.ui`, `mods.render`
//! and `mods.settings.get` are reads; `mods.uiEvent` and `mods.runCommand`
//! need write; everything else changes what code runs and is admin-only (not
//! listed in the scope tables in `dispatch.rs`).

use super::*;

use crate::mods::{self as runtime, ModsApiError};

fn to_error(error: ModsApiError) -> ErrorShape {
    ErrorShape::new(error.code(), error.message)
}

fn string_param(ctx: &MethodContext, key: &str) -> Result<String, ErrorShape> {
    ctx.params
        .get(key)
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .ok_or_else(|| ErrorShape::new(error_codes::INVALID_REQUEST, format!("missing {key}")))
}

fn string_list(ctx: &MethodContext, key: &str) -> Result<Vec<String>, ErrorShape> {
    match ctx.params.get(key) {
        None | Some(serde_json::Value::Null) => Ok(Vec::new()),
        Some(value) => serde_json::from_value(value.clone()).map_err(|_| {
            ErrorShape::new(
                error_codes::INVALID_REQUEST,
                format!("{key} must be a list of strings"),
            )
        }),
    }
}

fn register_ui(reg: &mut MethodRegistry) {
    reg.register(
        "mods.ui",
        Box::new(|_ctx| Box::pin(async move { runtime::ui().await.map_err(to_error) })),
    );

    reg.register(
        "mods.render",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                let surface = string_param(&ctx, "surface")?;
                runtime::render(&id, &surface).await.map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.uiEvent",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                let surface = string_param(&ctx, "surface")?;
                let event = ctx
                    .params
                    .get("event")
                    .cloned()
                    .ok_or_else(|| ErrorShape::new(error_codes::INVALID_REQUEST, "missing event"))
                    .and_then(|value| {
                        serde_json::from_value(value).map_err(|error| {
                            ErrorShape::new(error_codes::INVALID_REQUEST, error.to_string())
                        })
                    })?;
                runtime::ui_event(&id, &surface, event)
                    .await
                    .map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.runCommand",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                let command = string_param(&ctx, "command")?;
                runtime::run_command(&id, &command).await.map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.settings.get",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                runtime::settings(&id).await.map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.settings.set",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                let values = ctx
                    .params
                    .get("values")
                    .cloned()
                    .map(serde_json::from_value)
                    .transpose()
                    .map_err(|_| {
                        ErrorShape::new(error_codes::INVALID_REQUEST, "values must be an object")
                    })?
                    .unwrap_or_default();
                runtime::set_settings(&ctx.state, &id, values)
                    .await
                    .map_err(to_error)
            })
        }),
    );
}

fn register_registry(reg: &mut MethodRegistry) {
    use crate::mods_registry as registry;

    reg.register(
        "mods.registry.list",
        Box::new(|_ctx| Box::pin(async move { registry::list().await.map_err(to_error) })),
    );

    reg.register(
        "mods.updates.check",
        Box::new(|_ctx| Box::pin(async move { registry::check_updates().await.map_err(to_error) })),
    );

    reg.register(
        "mods.registry.install",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                let version = ctx
                    .params
                    .get("version")
                    .and_then(|value| value.as_str())
                    .map(ToOwned::to_owned);
                registry::install(&ctx.state, &id, version.as_deref())
                    .await
                    .map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.update",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                registry::update(&ctx.state, &id).await.map_err(to_error)
            })
        }),
    );
}

pub(super) fn register(reg: &mut MethodRegistry) {
    register_ui(reg);
    register_registry(reg);

    reg.register(
        "mods.list",
        Box::new(|_ctx| Box::pin(async move { runtime::list().await.map_err(to_error) })),
    );

    reg.register(
        "mods.get",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                runtime::get(&id).await.map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.install",
        Box::new(|ctx| {
            Box::pin(async move {
                let path = string_param(&ctx, "path")?;
                runtime::install(&ctx.state, &path).await.map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.grant",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                let consent_hash = string_param(&ctx, "consentHash")?;
                let enable = ctx
                    .params
                    .get("enable")
                    .and_then(|value| value.as_bool())
                    .unwrap_or(false);
                let deny = string_list(&ctx, "deny")?;
                runtime::grant(&ctx.state, ctx.caller, &id, &consent_hash, &deny, enable)
                    .await
                    .map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.revoke",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                runtime::revoke(&ctx.state, &id).await.map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.enable",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                runtime::enable(&ctx.state, &id).await.map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.disable",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                runtime::disable(&ctx.state, &id).await.map_err(to_error)
            })
        }),
    );

    reg.register(
        "mods.uninstall",
        Box::new(|ctx| {
            Box::pin(async move {
                let id = string_param(&ctx, "id")?;
                runtime::uninstall(&ctx.state, &id).await.map_err(to_error)
            })
        }),
    );
}
