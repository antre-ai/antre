use super::*;

fn sorted_mode_presets(
    config: &antre_config::AntreConfig,
) -> Vec<(String, antre_config::ModePreset)> {
    let mut modes: Vec<(String, antre_config::ModePreset)> = config
        .modes
        .presets
        .iter()
        .filter(|(_, preset)| !preset.prompt.trim().is_empty())
        .map(|(id, preset)| (id.clone(), preset.clone()))
        .collect();
    modes.sort_by(|(left_id, left), (right_id, right)| {
        let left_name = left.name.as_deref().unwrap_or(left_id);
        let right_name = right.name.as_deref().unwrap_or(right_id);
        left_name
            .to_lowercase()
            .cmp(&right_name.to_lowercase())
            .then_with(|| left_id.cmp(right_id))
    });
    modes
}

/// One mode of `modes.list`.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ModeEntry {
    id: String,
    name: String,
    description: String,
    prompt: String,
    /// The name and the description are the ones Antre ships.
    built_in: bool,
}

fn mode_entries(config: &antre_config::AntreConfig) -> Vec<ModeEntry> {
    let built_in = config.modes.ids_with_built_in_texts();
    sorted_mode_presets(config)
        .into_iter()
        .map(|(id, preset)| ModeEntry {
            built_in: built_in.contains(&id),
            id,
            name: preset.name.unwrap_or_default(),
            description: preset.description.unwrap_or_default(),
            prompt: preset.prompt,
        })
        .collect()
}

fn parse_mode_id_param(params: &serde_json::Value) -> Option<String> {
    params
        .get("mode_id")
        .or_else(|| params.get("modeId"))
        .or_else(|| params.get("id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

async fn session_key_for_mode_set(ctx: &MethodContext) -> Result<String, ErrorShape> {
    if let Some(session_key) = ctx
        .params
        .get("session_key")
        .or_else(|| ctx.params.get("sessionKey"))
        .or_else(|| ctx.params.get("key"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Ok(session_key.to_string());
    }
    active_session_key_for_ctx(ctx).await.ok_or_else(|| {
        ErrorShape::new(
            error_codes::INVALID_REQUEST,
            "missing 'session_key' parameter",
        )
    })
}

pub(super) fn register(reg: &mut MethodRegistry) {
    reg.register(
        "modes.list",
        Box::new(|_ctx| {
            Box::pin(async move {
                let config = antre_config::discover_and_load();
                Ok(serde_json::json!({ "modes": mode_entries(&config) }))
            })
        }),
    );

    reg.register(
        "modes.set_session",
        Box::new(|ctx| {
            Box::pin(async move {
                let session_key = session_key_for_mode_set(&ctx).await?;
                let config = antre_config::discover_and_load();
                let mode_id = parse_mode_id_param(&ctx.params);
                if let Some(ref id) = mode_id
                    && !config.modes.presets.contains_key(id)
                {
                    return Err(ErrorShape::new(
                        error_codes::INVALID_REQUEST,
                        format!("mode '{id}' not found"),
                    ));
                }

                let Some(ref meta) = ctx.state.services.session_metadata else {
                    return Err(ErrorShape::new(
                        error_codes::UNAVAILABLE,
                        "session metadata not available",
                    ));
                };
                meta.upsert(&session_key, None)
                    .await
                    .map_err(|e| ErrorShape::new(error_codes::UNAVAILABLE, e.to_string()))?;
                meta.set_mode_id(&session_key, mode_id.as_deref())
                    .await
                    .map_err(|e| ErrorShape::new(error_codes::UNAVAILABLE, e.to_string()))?;

                broadcast(
                    &ctx.state,
                    "session",
                    serde_json::json!({
                        "kind": "patched",
                        "sessionKey": session_key,
                    }),
                    BroadcastOpts {
                        drop_if_slow: true,
                        ..Default::default()
                    },
                )
                .await;

                Ok(serde_json::json!({ "ok": true, "mode_id": mode_id }))
            })
        }),
    );
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mode_is_built_in_until_its_texts_change() {
        let mut config = antre_config::AntreConfig::default();
        if let Some(plan) = config.modes.presets.get_mut("plan") {
            plan.description = Some("my way of planning".into());
        }
        if let Some(review) = config.modes.presets.get_mut("review") {
            review.prompt = "Look for races first.".into();
        }
        config
            .modes
            .presets
            .insert("mine".into(), antre_config::ModePreset {
                name: Some("Concise".into()),
                description: Some("brief, direct answers".into()),
                prompt: "Short.".into(),
            });

        let entries = mode_entries(&config);
        let built_in = |id: &str| {
            entries
                .iter()
                .find(|entry| entry.id == id)
                .map(|entry| entry.built_in)
        };
        assert_eq!(built_in("concise"), Some(true));
        assert_eq!(
            built_in("review"),
            Some(true),
            "the prompt is not a text of the list"
        );
        assert_eq!(built_in("plan"), Some(false));
        assert_eq!(built_in("mine"), Some(false));

        let wire = serde_json::to_value(&entries[0]).unwrap();
        assert!(wire.get("builtIn").is_some());
        assert!(wire.get("prompt").is_some());
    }
}
