use super::*;

#[test]
fn filter_ui_history_shows_boundaries_without_their_context_at_stable_indices() {
    let messages = vec![
        serde_json::json!({"role": "user", "content": "before", "seq": 1}),
        serde_json::json!({
            "role": "compaction",
            "summary": "what happened",
            "context": [{"role": "user", "content": "[Conversation Summary]\n\nwhat happened"}],
            "compacted_messages": 1,
        }),
        serde_json::json!({"role": "user", "content": "[Conversation Summary]\n\nlegacy"}),
        serde_json::json!({"role": "user", "content": "after", "seq": 2}),
    ];
    let filtered = filter_ui_history(messages);
    assert_eq!(filtered[1]["role"], "compaction");
    assert_eq!(filtered[1]["summary"], "what happened");
    assert!(filtered[1].get("context").is_none());
    assert_eq!(filtered[1]["historyIndex"], 1);
    assert_eq!(filtered[2]["role"], "compaction");
    assert_eq!(filtered[2]["legacy"], true);
    assert_eq!(filtered[2]["historyIndex"], 2);
    assert_eq!(filtered[3]["historyIndex"], 3);
}
