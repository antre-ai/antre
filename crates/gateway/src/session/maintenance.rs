use super::{code_states::FileMode, *};

/// Whether the bulk "delete all sessions" action deletes this session.
///
/// One rule for every channel: `main`, cron jobs, and every channel session
/// are kept; everything else is deleted. A channel session is one that carries
/// a channel binding or whose key scheme is a known [`antre_channels::ChannelType`]
/// (`discord:`, `slack:`, `matrix:`, `telegram:`, …). Treating all channels
/// identically replaces the old per-channel special-casing, where only
/// `telegram:` and `msteams:` keys were spared by prefix.
fn is_cleared_by_clear_all(key: &str, channel_bound: bool) -> bool {
    !(key == "main" || key.starts_with("cron:") || channel_bound || key_names_channel(key))
}

/// Whether a session key's scheme (`scheme:…`) names a known channel type.
fn key_names_channel(key: &str) -> bool {
    key.split_once(':')
        .is_some_and(|(scheme, _)| scheme.parse::<antre_channels::ChannelType>().is_ok())
}

/// A user message a session can be rewound to, with the runs that followed
/// it (their file checkpoints are what "restore files" undoes).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RewindPoint {
    /// Position of the user message in the raw history.
    pub index: usize,
    pub text: String,
    /// The message carries images or documents, so it cannot be resent as text.
    pub has_attachments: bool,
    pub run_ids: Vec<String>,
    /// One of `run_ids` changed a file the agent checkpointed.
    pub files_changed: bool,
    /// The message's `created_at`, which `sessions.truncate` checks.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<i64>,
    /// User messages after this one, which `sessions.truncate` checks.
    pub users_after: usize,
}

fn user_message_text(message: &Value) -> (String, bool) {
    match message.get("content") {
        Some(Value::String(text)) => (text.clone(), message.get("documents").is_some()),
        Some(Value::Array(blocks)) => {
            let text = blocks
                .iter()
                .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n");
            let has_media = blocks
                .iter()
                .any(|block| block.get("type").and_then(Value::as_str) != Some("text"));
            (text, has_media || message.get("documents").is_some())
        },
        _ => (String::new(), message.get("documents").is_some()),
    }
}

/// Files that the `media_image` blocks of `messages` point to.
fn media_image_filenames(messages: &[Value]) -> Vec<&str> {
    messages
        .iter()
        .filter(|message| message.get("role").and_then(Value::as_str) == Some("user"))
        .filter_map(|message| message.get("content").and_then(Value::as_array))
        .flatten()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("media_image"))
        .filter_map(|block| block.get("filename").and_then(Value::as_str))
        .collect()
}

/// A fork references its images by file name in its own media folder, so it
/// gets a copy of each original.
pub(crate) async fn copy_media_images(
    store: &SessionStore,
    from: &str,
    to: &str,
    messages: &[Value],
) {
    for filename in media_image_filenames(messages) {
        let copied = match store.read_media(from, filename).await {
            Ok(bytes) => store.save_media(to, filename, &bytes).await.map(|_| ()),
            Err(error) => Err(error),
        };
        if let Err(error) = copied {
            tracing::warn!(from, to, filename, %error, "could not copy a session image to the fork");
        }
    }
}

/// Every user message with the run ids seen from it up to the next one.
pub(crate) fn rewind_points(turns: Vec<antre_sessions::UserTurnEntry>) -> Vec<RewindPoint> {
    let count = turns.len();
    turns
        .into_iter()
        .enumerate()
        .map(|(position, turn)| {
            let (text, has_attachments) = user_message_text(&turn.message);
            RewindPoint {
                index: turn.index,
                text,
                has_attachments,
                run_ids: turn.run_ids,
                files_changed: false,
                created_at: turn.message.get("created_at").and_then(Value::as_i64),
                users_after: count - 1 - position,
            }
        })
        .collect()
}

/// The `expect` parameter of `sessions.truncate`: what the client saw at the
/// message it rewinds to.
fn truncate_check(params: &Value) -> Result<antre_sessions::versions::TruncateCheck, String> {
    let Some(expect) = params.get("expect").filter(|value| !value.is_null()) else {
        return Ok(antre_sessions::versions::TruncateCheck::default());
    };
    let usize_field = |name: &str| -> Result<Option<usize>, String> {
        match expect.get(name) {
            None | Some(Value::Null) => Ok(None),
            Some(value) => value
                .as_u64()
                .and_then(|value| usize::try_from(value).ok())
                .map(Some)
                .ok_or_else(|| format!("'expect.{name}' must be a count")),
        }
    };
    Ok(antre_sessions::versions::TruncateCheck {
        created_at: match expect.get("createdAt") {
            None | Some(Value::Null) => None,
            Some(value) => Some(
                value
                    .as_i64()
                    .ok_or_else(|| "'expect.createdAt' must be a timestamp".to_string())?,
            ),
        },
        role: expect
            .get("role")
            .and_then(Value::as_str)
            .map(str::to_string),
        users_after: usize_field("usersAfter")?,
    })
}

impl LiveSessionService {
    pub(super) async fn delete_impl(&self, params: Value) -> ServiceResult {
        let key = params
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'key' parameter".to_string())?;

        let force = params
            .get("force")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        // Check for worktree cleanup before deleting metadata.
        if let Some(entry) = self.metadata.get(key).await
            && entry.worktree_branch.is_some()
            && let Some(ref project_id) = entry.project_id
            && let Some(ref project_store) = self.project_store
            && let Ok(Some(project)) = project_store.get(project_id).await
        {
            let project_dir = &project.directory;
            let wt_dir = project_dir.join(".antre-worktrees").join(key);

            // Safety checks unless force is set.
            if !force
                && wt_dir.exists()
                && let Ok(true) =
                    antre_projects::WorktreeManager::has_uncommitted_changes(&wt_dir).await
            {
                return Err(
                    "worktree has uncommitted changes; use force: true to delete anyway".into(),
                );
            }

            // Run teardown command if configured.
            if let Some(ref cmd) = project.teardown_command
                && wt_dir.exists()
                && let Err(e) =
                    antre_projects::WorktreeManager::run_teardown(&wt_dir, cmd, project_dir, key)
                        .await
            {
                tracing::warn!("worktree teardown failed: {e}");
            }

            if let Err(e) = antre_projects::WorktreeManager::cleanup(project_dir, key).await {
                tracing::warn!("worktree cleanup failed: {e}");
            }
        }

        self.store.clear(key).await.map_err(ServiceError::message)?;
        if let Some(states) = &self.code_states {
            states.forget(key).await;
        }

        // Clean up sandbox resources for this session.
        if let Some(ref router) = self.sandbox_router
            && let Err(e) = router.cleanup_session(key).await
        {
            tracing::warn!("sandbox cleanup for session {key}: {e}");
        }

        // Cascade-delete session state.
        if let Some(ref state_store) = self.state_store
            && let Err(e) = state_store.delete_session(key).await
        {
            tracing::warn!("session state cleanup for {key}: {e}");
        }

        #[cfg(feature = "fs-tools")]
        if let Some(ref fs_state) = self.fs_state {
            let mut guard = fs_state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.remove_session(key);
        }

        self.metadata.remove(key).await;

        // Dispatch SessionEnd hook (read-only).
        if let Some(ref hooks) = self.hook_registry {
            let payload = antre_common::hooks::HookPayload::SessionEnd {
                session_key: key.to_string(),
            };
            if let Err(e) = hooks.dispatch(&payload).await {
                warn!(session = %key, error = %e, "SessionEnd hook failed");
            }
        }

        Ok(serde_json::json!({ "ok": true }))
    }

    pub(super) async fn rewind_points_impl(&self, params: Value) -> ServiceResult {
        let key = params
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'key' parameter".to_string())?;
        let (turns, message_count) = self
            .store
            .user_turns(key)
            .await
            .map_err(ServiceError::message)?;
        let mut points = rewind_points(turns);
        if let Some(states) = &self.code_states {
            let changed = states.runs_with_file_changes(key);
            for point in &mut points {
                point.files_changed = point.run_ids.iter().any(|id| changed.contains(id));
            }
        }
        Ok(serde_json::json!({
            "key": key,
            "messageCount": message_count,
            "points": points,
        }))
    }

    /// Keep the first `keep` messages of a session; the rest is kept as an
    /// earlier version. With `expect`, the message at `keep` must still be
    /// the one the client chose. The caller must make sure no run is writing
    /// to the session.
    pub(super) async fn truncate_impl(&self, params: Value) -> ServiceResult {
        let key = params
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'key' parameter".to_string())?;
        let keep = params
            .get("keep")
            .and_then(|v| v.as_u64())
            .and_then(|keep| usize::try_from(keep).ok())
            .ok_or_else(|| "missing 'keep' parameter".to_string())?;
        let files = FileMode::from_params(&params)?;
        let check = truncate_check(&params)?;
        let states = self
            .code_states
            .as_ref()
            .filter(|states| states.has_file_changes(key));
        let outcome = self
            .metadata
            .versions()
            .truncate(&self.store, key, keep, &check, states.is_some())
            .await
            .map_err(ServiceError::message)?;
        self.metadata
            .touch(key, u32::try_from(outcome.kept).unwrap_or(u32::MAX))
            .await;
        let mut files_outcome = None;
        if let (Some(states), Some(branch)) = (states, outcome.branch.as_ref()) {
            // Saved even when the files stay, so switching back to the
            // version cut off here brings its files back.
            states.save(key, branch).await;
            if files == FileMode::Restore {
                files_outcome = Some(states.undo(key, &branch.run_ids).await);
            }
        }
        Ok(serde_json::json!({
            "key": key,
            "messageCount": outcome.kept,
            "removed": outcome.removed,
            "files": files_outcome,
        }))
    }

    pub(super) async fn versions_impl(&self, params: Value) -> ServiceResult {
        let key = params
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'key' parameter".to_string())?;
        let groups = self
            .metadata
            .versions()
            .list(&self.store, key)
            .await
            .map_err(ServiceError::message)?;
        let files_changed = self
            .code_states
            .as_ref()
            .is_some_and(|states| states.has_file_changes(key));
        Ok(serde_json::json!({ "key": key, "groups": groups, "filesChanged": files_changed }))
    }

    /// The caller must make sure no run is writing to the session.
    pub(super) async fn switch_version_impl(&self, params: Value) -> ServiceResult {
        let key = params
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'key' parameter".to_string())?;
        let anchor = params
            .get("anchor")
            .and_then(Value::as_u64)
            .and_then(|anchor| usize::try_from(anchor).ok())
            .ok_or_else(|| "missing 'anchor' parameter".to_string())?;
        let position = params
            .get("position")
            .and_then(Value::as_u64)
            .and_then(|position| u32::try_from(position).ok())
            .ok_or_else(|| "missing 'position' parameter".to_string())?;
        let files = FileMode::from_params(&params)?;
        let states = self
            .code_states
            .as_ref()
            .filter(|states| states.has_file_changes(key));
        let outcome = self
            .metadata
            .versions()
            .switch(&self.store, key, anchor, position, states.is_some())
            .await
            .map_err(ServiceError::message)?;
        self.metadata
            .touch(key, u32::try_from(outcome.count).unwrap_or(u32::MAX))
            .await;
        let mut files_outcome = None;
        if let (Some(states), Some(left)) = (states, outcome.left.as_ref()) {
            states.save(key, left).await;
            if files == FileMode::Restore
                && let Some(entered) = outcome.entered.as_ref()
            {
                files_outcome = Some(states.switch_files(key, left, entered).await);
            }
        }
        Ok(serde_json::json!({ "key": key, "messageCount": outcome.count, "files": files_outcome }))
    }

    pub(super) async fn fork_impl(&self, params: Value) -> ServiceResult {
        let parent_key = params
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'key' parameter".to_string())?;
        let label = params
            .get("label")
            .and_then(|v| v.as_str())
            .map(String::from);

        let messages = self
            .store
            .read(parent_key)
            .await
            .map_err(ServiceError::message)?;
        let msg_count = messages.len();

        let fork_point = params
            .get("forkPoint")
            .and_then(|v| v.as_u64())
            .map(|v| v as usize)
            .unwrap_or(msg_count);

        if fork_point > msg_count {
            return Err(format!("forkPoint {fork_point} exceeds message count {msg_count}").into());
        }

        let new_key = format!("session:{}", uuid::Uuid::new_v4());
        let forked_messages: Vec<Value> = messages[..fork_point].to_vec();

        copy_media_images(&self.store, parent_key, &new_key, &forked_messages).await;
        self.store
            .replace_history(&new_key, forked_messages)
            .await
            .map_err(ServiceError::message)?;

        let _entry = self
            .metadata
            .upsert(&new_key, label)
            .await
            .map_err(ServiceError::message)?;

        self.metadata.touch(&new_key, fork_point as u32).await;

        // Inherit model, project, mode, mcp_disabled, and agent_id from parent.
        if let Some(parent) = self.metadata.get(parent_key).await {
            let parent_agent = self.resolve_agent_id_for_entry(&parent, false).await;
            if parent.model.is_some() || parent.account_id.is_some() {
                self.metadata
                    .set_model_and_account(&new_key, parent.model, parent.account_id)
                    .await
                    .map_err(ServiceError::message)?;
            }
            if parent.project_id.is_some() {
                self.metadata
                    .set_project_id(&new_key, parent.project_id)
                    .await;
            }
            if parent.mcp_disabled.is_some() {
                self.metadata
                    .set_mcp_disabled(&new_key, parent.mcp_disabled)
                    .await;
            }
            if parent.mode_id.is_some() {
                let _ = self
                    .metadata
                    .set_mode_id(&new_key, parent.mode_id.as_deref())
                    .await;
            }
            let _ = self
                .metadata
                .set_agent_id(&new_key, Some(&parent_agent))
                .await;
            if parent.node_id.is_some() {
                let _ = self
                    .metadata
                    .set_node_id(&new_key, parent.node_id.as_deref())
                    .await;
            }
        } else {
            let default_agent = self.default_agent_id().await;
            let _ = self
                .metadata
                .set_agent_id(&new_key, Some(&default_agent))
                .await;
        }

        // Set parent relationship.
        self.metadata
            .set_parent(
                &new_key,
                Some(parent_key.to_string()),
                Some(fork_point as u32),
            )
            .await;

        // Re-fetch after all mutations to get the final version.
        let final_entry = self
            .metadata
            .get(&new_key)
            .await
            .ok_or_else(|| format!("forked session '{new_key}' not found after creation"))?;
        Ok(serde_json::json!({
            "sessionKey": new_key,
            "id": final_entry.id,
            "label": final_entry.label,
            "forkPoint": fork_point,
            "messageCount": fork_point,
            "agent_id": final_entry.agent_id,
            "agentId": final_entry.agent_id,
            "node_id": final_entry.node_id,
            "version": final_entry.version,
        }))
    }

    pub(super) async fn branches_impl(&self, params: Value) -> ServiceResult {
        let key = params
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'key' parameter".to_string())?;

        let children = self.metadata.list_children(key).await;
        let items: Vec<Value> = children
            .into_iter()
            .map(|e| {
                serde_json::json!({
                    "key": e.key,
                    "label": e.label,
                    "forkPoint": e.fork_point,
                    "messageCount": e.message_count,
                    "createdAt": e.created_at,
                })
            })
            .collect();
        Ok(serde_json::json!(items))
    }

    pub(super) async fn search_impl(&self, params: Value) -> ServiceResult {
        let query = params
            .get("query")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();

        if query.is_empty() {
            return Ok(serde_json::json!([]));
        }

        let max = params.get("limit").and_then(|v| v.as_u64()).unwrap_or(20) as usize;
        let include_archived = params
            .get("includeArchived")
            .and_then(|v| v.as_bool())
            .or_else(|| params.get("include_archived").and_then(|v| v.as_bool()))
            .unwrap_or(false);
        let search_limit = if include_archived {
            max
        } else {
            max.saturating_mul(10).min(200)
        };

        let known_keys = self
            .metadata
            .list()
            .await
            .into_iter()
            .map(|entry| entry.key)
            .collect::<Vec<_>>();
        let results = self
            .store
            .search_known_keys(query, search_limit, &known_keys)
            .await
            .map_err(ServiceError::message)?;

        let enriched: Vec<Value> = {
            let mut out = Vec::with_capacity(results.len());
            for r in results {
                let (label, archived) = match self.metadata.get(&r.session_key).await {
                    Some(entry) => (entry.label, entry.archived),
                    None => (None, false),
                };
                if archived && !include_archived {
                    continue;
                }
                out.push(serde_json::json!({
                    "sessionKey": r.session_key,
                    "snippet": r.snippet,
                    "role": r.role,
                    "messageIndex": r.message_index,
                    "label": label,
                    "archived": archived,
                }));
                if out.len() >= max {
                    break;
                }
            }
            out
        };

        Ok(serde_json::json!(enriched))
    }

    pub(super) async fn mark_seen_impl(&self, key: &str) {
        self.metadata.mark_seen(key).await;
    }

    pub(super) async fn clear_all_impl(&self) -> ServiceResult {
        let all = self.metadata.list().await;
        let mut deleted = 0u32;

        for entry in &all {
            if !is_cleared_by_clear_all(&entry.key, entry.channel_binding.is_some()) {
                continue;
            }

            // Reuse delete logic via params.
            let params = serde_json::json!({ "key": entry.key, "force": true });
            if let Err(e) = self.delete_impl(params).await {
                warn!(session = %entry.key, error = %e, "clear_all: failed to delete session");
                continue;
            }
            deleted += 1;
        }

        // Close all browser containers since all user sessions are being cleared.
        if let Some(ref browser) = self.browser_service {
            info!("closing all browser sessions after clear_all");
            browser.close_all().await;
        }

        Ok(serde_json::json!({ "deleted": deleted }))
    }

    pub(super) async fn run_detail_impl(&self, params: Value) -> ServiceResult {
        let session_key = params
            .get("sessionKey")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'sessionKey' parameter".to_string())?;
        let run_id = params
            .get("runId")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'runId' parameter".to_string())?;

        let messages = self
            .store
            .read_by_run_id(session_key, run_id)
            .await
            .map_err(|e| e.to_string())?;

        // Build summary counts.
        let mut user_messages = 0u32;
        let mut tool_calls = 0u32;
        let mut assistant_messages = 0u32;

        for msg in &messages {
            match msg.get("role").and_then(|v| v.as_str()) {
                Some("user") => user_messages += 1,
                Some("assistant") => assistant_messages += 1,
                Some("tool_result") => tool_calls += 1,
                _ => {},
            }
        }

        Ok(serde_json::json!({
            "runId": run_id,
            "messages": messages,
            "summary": {
                "userMessages": user_messages,
                "toolCalls": tool_calls,
                "assistantMessages": assistant_messages,
            }
        }))
    }
}

#[cfg(test)]
mod clear_all_rule_tests {
    use super::{is_cleared_by_clear_all, key_names_channel};

    #[test]
    fn main_and_cron_are_kept() {
        assert!(!is_cleared_by_clear_all("main", false));
        assert!(!is_cleared_by_clear_all("cron:nightly-backup", false));
    }

    #[test]
    fn every_channel_is_kept_consistently() {
        // All channels are treated the same: kept by their key scheme, whether
        // or not a channel binding happens to be set. This is the behaviour
        // that discord/slack/matrix lacked before the unification.
        for scheme in [
            "telegram",
            "msteams",
            "discord",
            "slack",
            "matrix",
            "signal",
            "whatsapp",
            "nostr",
            "telephony",
        ] {
            let key = format!("{scheme}:acct:chat");
            assert!(
                !is_cleared_by_clear_all(&key, false),
                "{scheme} session should be kept by its key scheme"
            );
            assert!(key_names_channel(&key), "{scheme} should be a channel key");
        }
    }

    #[test]
    fn channel_bound_session_is_kept_even_without_prefix() {
        assert!(!is_cleared_by_clear_all("01J9ZABCDEF", true));
    }

    #[test]
    fn ordinary_sessions_are_deleted() {
        assert!(is_cleared_by_clear_all("01J9ZABCDEF", false));
        assert!(is_cleared_by_clear_all("my-notes", false));
        // A bare scheme with no known channel is not spared.
        assert!(is_cleared_by_clear_all("project:thing", false));
        assert!(!key_names_channel("project:thing"));
    }
}
