//! A session as the web UI lists it, the same in `sessions.list` and in the
//! `session` events that update that list.

use {
    antre_sessions::{
        metadata::{SessionEntry, SqliteSessionMetadata},
        session_events::SessionEvent,
    },
    serde_json::{Value, json},
};

use {
    super::{
        SESSION_PREVIEW_MAX_CHARS, api_key_names, service::is_current_channel_session,
        truncate_preview,
    },
    crate::{
        account_choice,
        state::{GatewayState, SharedProviderRegistry},
    },
};

pub(super) async fn of(
    metadata: &SqliteSessionMetadata,
    providers: Option<&SharedProviderRegistry>,
    entry: &SessionEntry,
) -> Value {
    let account_removed_label = match providers {
        Some(providers) => {
            account_choice::removed_label(
                providers,
                entry.model.as_deref(),
                entry.account_id.as_deref(),
            )
            .await
        },
        None => None,
    };
    let preview = entry
        .preview
        .as_deref()
        .map(|text| truncate_preview(text, SESSION_PREVIEW_MAX_CHARS));
    let external_agent_kind = entry.external_agent_kind.map(|kind| kind.as_str());

    json!({
        "id": entry.id,
        "key": entry.key,
        "label": entry.label,
        "model": entry.model,
        "accountId": entry.account_id,
        "accountRemovedLabel": account_removed_label,
        "createdAt": entry.created_at,
        "updatedAt": entry.updated_at,
        "messageCount": entry.message_count,
        "lastSeenMessageCount": entry.last_seen_message_count,
        "projectId": entry.project_id,
        "sandbox_enabled": entry.sandbox_enabled,
        "sandbox_image": entry.sandbox_image,
        "worktree_branch": entry.worktree_branch,
        "channelBinding": entry.channel_binding,
        "activeChannel": is_current_channel_session(metadata, entry).await,
        "parentSessionKey": entry.parent_session_key,
        "forkPoint": entry.fork_point,
        "mcpDisabled": entry.mcp_disabled,
        "autoApprove": entry.auto_approve,
        "permissionMode": entry.permission_mode,
        "sandboxNetwork": entry.sandbox_network,
        "preview": preview,
        "archived": entry.archived,
        "agent_id": entry.agent_id,
        "agentId": entry.agent_id,
        "mode_id": entry.mode_id,
        "modeId": entry.mode_id,
        "node_id": entry.node_id,
        "external_agent_kind": external_agent_kind,
        "externalAgentKind": external_agent_kind,
        "externalAgentId": entry.external_agent_id,
        "externalSessionId": entry.external_session_id,
        "apiKeyId": entry.api_key_id,
        "version": entry.version,
    })
}

/// What a `session` event tells the clients.
pub async fn event_payload(state: &GatewayState, event: &SessionEvent) -> Value {
    let (kind, session_key) = match event {
        SessionEvent::Created { session_key } => ("created", session_key),
        SessionEvent::Deleted { session_key } => ("deleted", session_key),
        SessionEvent::Patched { session_key } => ("patched", session_key),
    };
    let mut payload = json!({ "kind": kind, "sessionKey": session_key });
    if !matches!(event, SessionEvent::Deleted { .. })
        && let Some(metadata) = &state.services.session_metadata
        && let Some(entry) = metadata.get(session_key).await
    {
        let mut entry = of(metadata, Some(state.llm_providers()), &entry).await;
        api_key_names::annotate(state, std::slice::from_mut(&mut entry)).await;
        payload["entry"] = entry;
    }
    payload
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::sync::Arc;

    use {
        antre_protocol::{ExternalAgentKind, PermissionMode},
        antre_service_traits::SessionService,
        antre_sessions::store::SessionStore,
    };

    use {
        super::*,
        crate::{
            auth::{AuthMode, ResolvedAuth},
            services::GatewayServices,
            session::LiveSessionService,
        },
    };

    async fn metadata() -> Arc<SqliteSessionMetadata> {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_projects::run_migrations(&pool).await.unwrap();
        antre_sessions::run_migrations(&pool).await.unwrap();
        for sql in [
            "INSERT INTO providers (id, kind, origin, created_at, updated_at) \
             VALUES ('deepseek', 'builtin', 'builtin', 0, 0)",
            "INSERT INTO provider_accounts (id, provider_id, slug, credential, origin, position, \
             created_at, updated_at) \
             VALUES ('acc_work', 'deepseek', 'work', 'api_key', 'ui', 0, 0, 0)",
        ] {
            sqlx::query(sql).execute(&pool).await.unwrap();
        }
        Arc::new(SqliteSessionMetadata::new(pool))
    }

    fn state(metadata: &Arc<SqliteSessionMetadata>) -> Arc<GatewayState> {
        GatewayState::new(
            ResolvedAuth {
                mode: AuthMode::Token,
                token: None,
                password: None,
            },
            GatewayServices::noop().with_session_metadata(Arc::clone(metadata)),
        )
    }

    #[tokio::test]
    async fn an_event_carries_the_row_of_the_session_list() {
        let metadata = metadata().await;
        metadata.upsert("main", None).await.unwrap();
        metadata.set_agent_id("main", Some("main")).await.unwrap();
        metadata
            .set_permission_mode("main", Some(PermissionMode::Plan))
            .await;
        metadata.set_auto_approve("main", Some(true)).await;
        metadata
            .set_sandbox_network("main", Some(antre_protocol::NetworkPolicy::Blocked))
            .await;
        metadata
            .set_account_id("main", Some("acc_work"))
            .await
            .unwrap();
        metadata
            .set_external_agent("main", Some(ExternalAgentKind::Codex), Some("ext-1".into()))
            .await;
        metadata
            .set_external_agent_id("main", Some("codex".into()))
            .await;

        let payload = event_payload(&state(&metadata), &SessionEvent::Patched {
            session_key: "main".into(),
        })
        .await;
        assert_eq!(payload["kind"], "patched");
        let entry = &payload["entry"];
        assert_eq!(entry["permissionMode"], "plan");
        assert_eq!(entry["autoApprove"], true);
        assert_eq!(entry["sandboxNetwork"], "blocked");
        assert_eq!(entry["accountId"], "acc_work");
        assert_eq!(entry["externalAgentKind"], "codex");
        assert_eq!(entry["externalAgentId"], "codex");
        assert_eq!(entry["externalSessionId"], "ext-1");

        let dir = tempfile::tempdir().unwrap();
        let service = LiveSessionService::new(
            Arc::new(SessionStore::new(dir.path().to_path_buf())),
            Arc::clone(&metadata),
        );
        assert_eq!(entry, &service.list().await.unwrap()[0]);
    }

    #[tokio::test]
    async fn a_deleted_session_has_no_row() {
        let metadata = metadata().await;
        let payload = event_payload(&state(&metadata), &SessionEvent::Deleted {
            session_key: "gone".into(),
        })
        .await;
        assert_eq!(payload, json!({ "kind": "deleted", "sessionKey": "gone" }));
    }
}
