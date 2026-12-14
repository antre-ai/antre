#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

async fn metadata(keys: &[&str]) -> SqliteSessionMetadata {
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::query("CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY)")
        .execute(&pool)
        .await
        .unwrap();
    SqliteSessionMetadata::init(&pool).await.unwrap();
    let meta = SqliteSessionMetadata::new(pool);
    for key in keys {
        meta.upsert(key, None).await.unwrap();
    }
    meta
}

async fn parent_of(meta: &SqliteSessionMetadata, key: &str) -> (Option<String>, Option<u32>) {
    let entry = meta.get(key).await.unwrap();
    (entry.parent_session_key, entry.fork_point)
}

#[tokio::test]
async fn nests_a_session_and_moves_it_back_to_the_top_level() {
    let meta = metadata(&["a", "b"]).await;
    meta.reparent("b", Some("a")).await.unwrap();
    assert_eq!(parent_of(&meta, "b").await, (Some("a".into()), None));

    meta.reparent("b", None).await.unwrap();
    assert_eq!(parent_of(&meta, "b").await, (None, None));
}

#[tokio::test]
async fn keeps_the_fork_point_when_the_parent_is_unchanged() {
    let meta = metadata(&["a", "b", "c"]).await;
    meta.set_parent("b", Some("a".into()), Some(4)).await;

    meta.reparent("b", Some("a")).await.unwrap();
    assert_eq!(parent_of(&meta, "b").await, (Some("a".into()), Some(4)));

    meta.reparent("b", Some("c")).await.unwrap();
    assert_eq!(parent_of(&meta, "b").await, (Some("c".into()), None));
}

#[tokio::test]
async fn clears_the_fork_point_when_moved_to_the_top_level() {
    let meta = metadata(&["a", "b"]).await;
    meta.set_parent("b", Some("a".into()), Some(4)).await;
    meta.reparent("b", None).await.unwrap();
    assert_eq!(parent_of(&meta, "b").await, (None, None));
}

#[tokio::test]
async fn refuses_nesting_a_session_under_itself() {
    let meta = metadata(&["a"]).await;
    assert_eq!(
        meta.reparent("a", Some("a")).await,
        Err(ReparentError::Cycle)
    );
}

#[tokio::test]
async fn refuses_nesting_a_session_under_a_descendant() {
    let meta = metadata(&["a", "b", "c"]).await;
    meta.reparent("b", Some("a")).await.unwrap();
    meta.reparent("c", Some("b")).await.unwrap();

    assert_eq!(
        meta.reparent("a", Some("c")).await,
        Err(ReparentError::Cycle)
    );
    assert_eq!(parent_of(&meta, "a").await, (None, None));
}

#[tokio::test]
async fn stops_on_a_cycle_already_stored() {
    let meta = metadata(&["a", "b", "c"]).await;
    meta.set_parent("a", Some("b".into()), None).await;
    meta.set_parent("b", Some("a".into()), None).await;
    meta.reparent("c", Some("a")).await.unwrap();
    assert_eq!(parent_of(&meta, "c").await, (Some("a".into()), None));
}

#[tokio::test]
async fn refuses_unknown_sessions_and_parents() {
    let meta = metadata(&["a"]).await;
    assert_eq!(
        meta.reparent("a", Some("ghost")).await,
        Err(ReparentError::UnknownParent("ghost".into()))
    );
    assert_eq!(
        meta.reparent("ghost", Some("a")).await,
        Err(ReparentError::UnknownSession("ghost".into()))
    );
}

#[tokio::test]
async fn refuses_cron_sessions_on_either_side() {
    let meta = metadata(&["a", "cron:daily"]).await;
    assert_eq!(
        meta.reparent("cron:daily", Some("a")).await,
        Err(ReparentError::Cron)
    );
    assert_eq!(
        meta.reparent("a", Some("cron:daily")).await,
        Err(ReparentError::Cron)
    );
}
