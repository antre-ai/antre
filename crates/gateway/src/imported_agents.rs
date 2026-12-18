//! Agents referenced by sessions imported from OpenClaw (`oc:<agent>:<id>`)
//! that have no agent persona. The `antre import openclaw` command and the
//! session watcher write sessions without the database, so the persona is
//! created here at startup instead.

use std::collections::{BTreeMap, HashSet};

use antre_sessions::metadata::{SessionEntry, SqliteSessionMetadata};

use crate::agent_persona::{AgentPersonaStore, CreateAgentParams, validate_agent_id};

/// The OpenClaw agent of an imported session key, when it names one.
fn imported_agent(key: &str) -> Option<&str> {
    let rest = key.strip_prefix("oc:")?;
    let (agent, _) = rest.split_once(':')?;
    validate_agent_id(agent).ok().map(|()| agent)
}

/// Group sessions by the missing agent they were imported for.
fn missing_agents<'a>(
    sessions: &'a [SessionEntry],
    known: &HashSet<String>,
) -> BTreeMap<&'a str, Vec<&'a SessionEntry>> {
    let mut missing: BTreeMap<&str, Vec<&SessionEntry>> = BTreeMap::new();
    for session in sessions {
        if let Some(agent) = imported_agent(&session.key)
            && !known.contains(agent)
        {
            missing.entry(agent).or_default().push(session);
        }
    }
    missing
}

/// Create a persona for each OpenClaw agent that imported sessions name but
/// no persona defines, and point those sessions back at it when an earlier
/// fallback moved them to the default agent. Returns the created ids.
pub async fn adopt_imported_agents(
    personas: &AgentPersonaStore,
    metadata: &SqliteSessionMetadata,
) -> anyhow::Result<Vec<String>> {
    let known: HashSet<String> = personas
        .list()
        .await?
        .into_iter()
        .map(|persona| persona.id)
        .collect();
    let default_id = personas.default_id().await?;
    let sessions = metadata.list().await;
    let mut created = Vec::new();
    for (agent, sessions) in missing_agents(&sessions, &known) {
        let fell_back: Vec<&SessionEntry> = sessions
            .into_iter()
            .filter(|session| match session.agent_id.as_deref() {
                None => true,
                Some(current) => current == default_id || current == agent,
            })
            .collect();
        // Every session already belongs to another agent, e.g. after the
        // user merged an OpenClaw agent into the Antre one that replaced it.
        if fell_back.is_empty() {
            continue;
        }
        personas
            .create(CreateAgentParams {
                id: agent.to_string(),
                name: agent.to_string(),
                emoji: None,
                theme: None,
                description: Some("Imported from OpenClaw".into()),
                voice_persona_id: None,
            })
            .await?;
        for session in &fell_back {
            metadata
                .set_agent_id_preserving_activity(&session.key, Some(agent))
                .await?;
        }
        tracing::info!(
            agent,
            sessions = fell_back.len(),
            "created the agent persona of imported OpenClaw sessions"
        );
        created.push(agent.to_string());
    }
    Ok(created)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn only_imported_keys_with_a_valid_agent_count() {
        assert_eq!(imported_agent("oc:cyberclaw:abc"), Some("cyberclaw"));
        assert_eq!(imported_agent("oc:main:abc"), None);
        assert_eq!(imported_agent("oc:Bad Id:abc"), None);
        assert_eq!(imported_agent("telegram:cyberclaw:abc"), None);
        assert_eq!(imported_agent("oc:cyberclaw"), None);
    }

    #[tokio::test]
    async fn imported_sessions_get_their_agent_back() {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY)")
            .execute(&pool)
            .await
            .unwrap();
        SqliteSessionMetadata::init(&pool).await.unwrap();
        sqlx::query(
            r#"CREATE TABLE agents (
                id TEXT PRIMARY KEY, name TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0, emoji TEXT, theme TEXT,
                description TEXT, voice_persona_id TEXT,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            )"#,
        )
        .execute(&pool)
        .await
        .unwrap();
        let data_dir = tempfile::tempdir().unwrap();
        let personas = AgentPersonaStore::new(pool.clone(), data_dir.path());
        personas.ensure_main_row().await.unwrap();
        let metadata = SqliteSessionMetadata::new(pool);

        for key in [
            "oc:cyberclaw:one",
            "oc:cyberclaw:two",
            "oc:main:three",
            "main",
        ] {
            metadata.upsert(key, None).await.unwrap();
        }
        metadata
            .set_agent_id("oc:cyberclaw:two", Some("main"))
            .await
            .unwrap();

        let created = adopt_imported_agents(&personas, &metadata).await.unwrap();
        assert_eq!(created, vec!["cyberclaw".to_string()]);
        assert!(personas.get("cyberclaw").await.unwrap().is_some());
        for key in ["oc:cyberclaw:one", "oc:cyberclaw:two"] {
            let entry = metadata.get(key).await.unwrap();
            assert_eq!(entry.agent_id.as_deref(), Some("cyberclaw"));
        }
        assert_eq!(metadata.get("oc:main:three").await.unwrap().agent_id, None);

        let again = adopt_imported_agents(&personas, &metadata).await.unwrap();
        assert!(again.is_empty());
    }

    #[tokio::test]
    async fn an_agent_merged_into_another_is_not_recreated() {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY)")
            .execute(&pool)
            .await
            .unwrap();
        SqliteSessionMetadata::init(&pool).await.unwrap();
        sqlx::query(
            r#"CREATE TABLE agents (
                id TEXT PRIMARY KEY, name TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0, emoji TEXT, theme TEXT,
                description TEXT, voice_persona_id TEXT,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            )"#,
        )
        .execute(&pool)
        .await
        .unwrap();
        let data_dir = tempfile::tempdir().unwrap();
        let personas = AgentPersonaStore::new(pool.clone(), data_dir.path());
        personas.ensure_main_row().await.unwrap();
        personas
            .create(CreateAgentParams {
                id: "cyberantre".into(),
                name: "CyberAntre".into(),
                emoji: None,
                theme: None,
                description: None,
                voice_persona_id: None,
            })
            .await
            .unwrap();
        let metadata = SqliteSessionMetadata::new(pool);
        metadata.upsert("oc:cyberclaw:one", None).await.unwrap();
        metadata
            .set_agent_id("oc:cyberclaw:one", Some("cyberantre"))
            .await
            .unwrap();

        let created = adopt_imported_agents(&personas, &metadata).await.unwrap();
        assert!(created.is_empty());
        assert!(personas.get("cyberclaw").await.unwrap().is_none());
        let entry = metadata.get("oc:cyberclaw:one").await.unwrap();
        assert_eq!(entry.agent_id.as_deref(), Some("cyberantre"));
    }
}
