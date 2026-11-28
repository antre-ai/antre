use super::*;

#[tokio::test]
async fn external_always_answers_are_reported_not_stored_as_commands() {
    let manager = ApprovalManager::default();
    let (id, rx) = manager
        .create_external_request("MCP tool srv/write {}", None, None)
        .await;
    manager
        .resolve(
            &id,
            ApprovalDecision::Approved,
            Some("MCP tool srv/write {}"),
        )
        .await;
    assert_eq!(rx.await.unwrap(), ApprovalDecision::Approved);
    assert!(manager.take_always(&id).await);
    assert!(!manager.take_always(&id).await);
    assert!(manager.approved_commands().await.is_empty());

    let (once, rx) = manager
        .create_external_request("MCP tool srv/write {}", None, None)
        .await;
    manager
        .resolve(&once, ApprovalDecision::Approved, None)
        .await;
    assert_eq!(rx.await.unwrap(), ApprovalDecision::Approved);
    assert!(!manager.take_always(&once).await);
}
