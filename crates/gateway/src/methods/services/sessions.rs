use super::*;

/// A session's run parked until a provider quota resets, or `null`.
pub(super) fn quota_wait_json(session_key: &str) -> serde_json::Value {
    antre_chat::quota_wait::pending(session_key)
        .as_ref()
        .map_or(
            serde_json::Value::Null,
            antre_chat::quota_wait::summary_json,
        )
}

/// The chat line after the sandbox of a session was switched. The channels show
/// the sentence; the web UI writes its own from `sandboxEnabled`.
fn sandbox_notice(session_key: &str, enabled: bool) -> serde_json::Value {
    let message = if enabled {
        "Sandbox enabled — commands now run in container."
    } else {
        "Sandbox disabled — commands now run on host."
    };
    serde_json::json!({
        "sessionKey": session_key,
        "state": "notice",
        "title": "Sandbox",
        "message": message,
        "sandboxEnabled": enabled,
    })
}

pub(super) fn register(reg: &mut MethodRegistry) {
    // Sessions
    reg.register(
        "sessions.list",
        Box::new(|ctx| {
            Box::pin(async move {
                let mut result = ctx
                    .state
                    .services
                    .session
                    .list()
                    .await
                    .map_err(ErrorShape::from)?;

                // Inject replying state so the frontend can restore the
                // thinking indicator after a full page reload.
                let active_keys = ctx.state.chat().active_session_keys().await;
                if let Some(arr) = result.as_array_mut() {
                    for entry in arr.iter_mut() {
                        let key_str = entry.get("key").and_then(|v| v.as_str()).map(String::from);
                        if let (Some(key), Some(obj)) = (key_str, entry.as_object_mut()) {
                            obj.insert(
                                "replying".to_string(),
                                serde_json::Value::Bool(active_keys.iter().any(|k| k == &key)),
                            );
                            obj.insert("quotaWait".to_string(), quota_wait_json(&key));
                        }
                    }
                    crate::session::api_key_names::annotate(&ctx.state, arr).await;
                }
                Ok(result)
            })
        }),
    );
    reg.register(
        "sessions.rows",
        Box::new(|ctx| Box::pin(async move { Ok(crate::session_rows::rows(&ctx.state).await) })),
    );
    reg.register(
        "sessions.preview",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .preview(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.search",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .search(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.resolve",
        Box::new(|ctx| {
            Box::pin(async move {
                let result = ctx
                    .state
                    .services
                    .session
                    .resolve(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)?;

                // Newly created sessions have an empty history array.
                let is_new = result
                    .get("history")
                    .and_then(|h| h.as_array())
                    .is_some_and(|a| a.is_empty());
                if is_new
                    && let Some(key) = result
                        .get("entry")
                        .and_then(|e| e.get("key"))
                        .and_then(|k| k.as_str())
                {
                    broadcast(
                        &ctx.state,
                        "session",
                        serde_json::json!({
                            "kind": "created",
                            "sessionKey": key,
                        }),
                        BroadcastOpts {
                            drop_if_slow: true,
                            ..Default::default()
                        },
                    )
                    .await;
                }
                Ok(result)
            })
        }),
    );
    reg.register(
        "sessions.patch",
        Box::new(|ctx| {
            Box::pin(async move {
                let key = ctx
                    .params
                    .get("key")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let sandbox_toggled = ctx.params.get("sandboxEnabled").is_some();
                let result = ctx
                    .state
                    .services
                    .session
                    .patch(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)?;
                let version = result.get("version").and_then(|v| v.as_u64()).unwrap_or(0);
                broadcast(
                    &ctx.state,
                    "session",
                    serde_json::json!({
                        "kind": "patched",
                        "sessionKey": key,
                        "version": version,
                    }),
                    BroadcastOpts::default(),
                )
                .await;
                if sandbox_toggled {
                    let enabled = result
                        .get("sandbox_enabled")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    broadcast(
                        &ctx.state,
                        "chat",
                        sandbox_notice(&key, enabled),
                        BroadcastOpts::default(),
                    )
                    .await;
                }
                Ok(result)
            })
        }),
    );
    reg.register(
        "sessions.voice.generate",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .voice_generate(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.reset",
        Box::new(|ctx| {
            Box::pin(async move {
                // Run session-end memory summary before clearing, if enabled.
                let key = ctx.params.get("key").and_then(|v| v.as_str()).unwrap_or("");
                if !key.is_empty() {
                    crate::session::summary::run_session_summary_if_enabled(&ctx.state, key).await;

                    // Export the session before the reset destroys its history.
                    let hooks = ctx.state.inner.read().await.hook_registry.clone();
                    if let Some(ref hooks) = hooks {
                        crate::session::dispatch_command_hook(hooks, key, "reset", None).await;
                    }
                }

                ctx.state
                    .services
                    .session
                    .reset(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.delete",
        Box::new(|ctx| {
            Box::pin(async move {
                let key = ctx
                    .params
                    .get("key")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let result = ctx
                    .state
                    .services
                    .session
                    .delete(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)?;
                if !key.is_empty() {
                    let _ = crate::loops::stop(&key);
                    broadcast(
                        &ctx.state,
                        "session",
                        serde_json::json!({
                            "kind": "deleted",
                            "sessionKey": key,
                        }),
                        BroadcastOpts {
                            drop_if_slow: true,
                            ..Default::default()
                        },
                    )
                    .await;
                }
                Ok(result)
            })
        }),
    );
    reg.register(
        "sessions.clear_all",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .clear_all()
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.compact",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .compact(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );

    reg.register(
        "sessions.fork",
        Box::new(|ctx| {
            Box::pin(async move {
                let result = ctx
                    .state
                    .services
                    .session
                    .fork(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)?;
                if let Some(key) = result.get("key").and_then(|k| k.as_str()) {
                    broadcast(
                        &ctx.state,
                        "session",
                        serde_json::json!({
                            "kind": "created",
                            "sessionKey": key,
                        }),
                        BroadcastOpts {
                            drop_if_slow: true,
                            ..Default::default()
                        },
                    )
                    .await;
                }
                Ok(result)
            })
        }),
    );
    reg.register(
        "sessions.rewind_points",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .rewind_points(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.truncate",
        Box::new(|ctx| {
            Box::pin(async move {
                let key = ctx
                    .params
                    .get("key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        ErrorShape::new(error_codes::INVALID_REQUEST, "missing 'key' parameter")
                    })?
                    .to_string();
                // A run appends to the history while it streams; cutting it
                // underneath would interleave old and new messages.
                if ctx
                    .state
                    .chat()
                    .active_session_keys()
                    .await
                    .iter()
                    .any(|active| active == &key)
                {
                    return Err(ErrorShape::new(
                        error_codes::INVALID_REQUEST,
                        "stop the running reply before rewinding this session",
                    ));
                }
                let result = ctx
                    .state
                    .services
                    .session
                    .truncate(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)?;
                broadcast(
                    &ctx.state,
                    "session",
                    serde_json::json!({ "kind": "truncated", "sessionKey": key }),
                    BroadcastOpts {
                        drop_if_slow: true,
                        ..Default::default()
                    },
                )
                .await;
                Ok(result)
            })
        }),
    );
    reg.register(
        "sessions.versions",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .versions(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.switch_version",
        Box::new(|ctx| {
            Box::pin(async move {
                let key = ctx
                    .params
                    .get("key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        ErrorShape::new(error_codes::INVALID_REQUEST, "missing 'key' parameter")
                    })?
                    .to_string();
                if ctx
                    .state
                    .chat()
                    .active_session_keys()
                    .await
                    .iter()
                    .any(|active| active == &key)
                {
                    return Err(ErrorShape::new(
                        error_codes::INVALID_REQUEST,
                        "stop the running reply before switching versions",
                    ));
                }
                let result = ctx
                    .state
                    .services
                    .session
                    .switch_version(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)?;
                broadcast(
                    &ctx.state,
                    "session",
                    serde_json::json!({ "kind": "versionSwitched", "sessionKey": key }),
                    BroadcastOpts {
                        drop_if_slow: true,
                        ..Default::default()
                    },
                )
                .await;
                Ok(result)
            })
        }),
    );
    reg.register(
        "sessions.branches",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .branches(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.run_detail",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .run_detail(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.generate_title",
        Box::new(|ctx| {
            Box::pin(async move {
                let key = ctx
                    .params
                    .get("key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        ErrorShape::new(error_codes::INVALID_REQUEST, "missing 'key' parameter")
                    })?
                    .to_string();
                let generated = crate::session::title::generate_title_for_session(&ctx.state, &key)
                    .await
                    .map_err(|e| ErrorShape::new(error_codes::UNAVAILABLE, e.to_string()))?;
                let label = if generated.is_some() {
                    generated
                } else if let Some(ref meta) = ctx.state.services.session_metadata {
                    meta.get(&key).await.and_then(|e| e.label)
                } else {
                    None
                };
                Ok(serde_json::json!({ "ok": true, "label": label }))
            })
        }),
    );
    reg.register(
        "sessions.share.create",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .share_create(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.share.list",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .share_list(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
    reg.register(
        "sessions.share.revoke",
        Box::new(|ctx| {
            Box::pin(async move {
                ctx.state
                    .services
                    .session
                    .share_revoke(ctx.params.clone())
                    .await
                    .map_err(ErrorShape::from)
            })
        }),
    );
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sandbox_notice_carries_the_state_beside_the_sentence() {
        let on = sandbox_notice("main", true);
        assert_eq!(on["sandboxEnabled"], true);
        assert_eq!(on["sessionKey"], "main");
        assert_eq!(on["title"], "Sandbox");
        assert!(on["message"].as_str().unwrap().contains("enabled"));

        let off = sandbox_notice("main", false);
        assert_eq!(off["sandboxEnabled"], false);
        assert!(off["message"].as_str().unwrap().contains("disabled"));
    }
}
