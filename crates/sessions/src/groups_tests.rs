#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

async fn store() -> SessionGroupStore {
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    antre_accounts::run_migrations(&pool).await.unwrap();
    crate::run_migrations(&pool).await.unwrap();
    SessionGroupStore::new(pool)
}

fn names(organization: &Organization) -> Vec<&str> {
    organization
        .groups
        .iter()
        .map(|group| group.name.as_str())
        .collect()
}

#[tokio::test]
async fn groups_are_listed_in_creation_order_and_can_be_reordered() {
    let store = store().await;
    let work = store.create(" Work ").await.unwrap();
    store.create("Home").await.unwrap();
    let later = store.create("Later").await.unwrap();
    assert_eq!(work.name, "Work");
    assert_eq!(names(&store.organization().await.unwrap()), [
        "Work", "Home", "Later"
    ]);

    store.reorder(&later.id, 0).await.unwrap();
    assert_eq!(names(&store.organization().await.unwrap()), [
        "Later", "Work", "Home"
    ]);
    store.reorder(&later.id, 99).await.unwrap();
    assert_eq!(names(&store.organization().await.unwrap()), [
        "Work", "Home", "Later"
    ]);
}

#[tokio::test]
async fn an_empty_name_is_refused_and_renaming_an_unknown_group_fails() {
    let store = store().await;
    assert!(store.create("   ").await.is_err());
    assert!(store.rename("missing", "x").await.is_err());
    let group = store.create("a").await.unwrap();
    store.rename(&group.id, "b").await.unwrap();
    assert_eq!(names(&store.organization().await.unwrap()), ["b"]);
}

#[tokio::test]
async fn moving_and_pinning_keep_each_other() {
    let store = store().await;
    let group = store.create("Work").await.unwrap();
    store.set_pinned("main", true).await.unwrap();
    store.move_session("main", Some(&group.id)).await.unwrap();

    let placement = store.organization().await.unwrap().placements["main"].clone();
    assert_eq!(placement, Placement {
        group_id: Some(group.id.clone()),
        pinned: true,
    });

    store.move_session("main", None).await.unwrap();
    let placement = store.organization().await.unwrap().placements["main"].clone();
    assert_eq!(placement, Placement {
        group_id: None,
        pinned: true,
    });
}

#[tokio::test]
async fn moving_to_an_unknown_group_fails() {
    let store = store().await;
    assert!(store.move_session("main", Some("missing")).await.is_err());
    assert!(store.organization().await.unwrap().placements.is_empty());
}

#[tokio::test]
async fn deleting_a_group_ungroups_its_sessions() {
    let store = store().await;
    let group = store.create("Work").await.unwrap();
    store.move_session("main", Some(&group.id)).await.unwrap();
    store.delete(&group.id).await.unwrap();

    let organization = store.organization().await.unwrap();
    assert!(organization.groups.is_empty());
    assert_eq!(organization.placements["main"].group_id, None);
}

#[tokio::test]
async fn forgetting_a_session_drops_its_placement() {
    let store = store().await;
    store.set_pinned("main", true).await.unwrap();
    store.forget("main").await.unwrap();
    assert!(store.organization().await.unwrap().placements.is_empty());
}
