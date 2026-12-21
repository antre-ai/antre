use {
    super::*,
    crate::{
        ContextLimits,
        compaction::{CompactionBoundary, model_context},
    },
    serde_json::json,
};

fn reply(turn: usize) -> Value {
    json!({
        "role": "assistant",
        "content": format!("answer {turn}"),
        "inputTokens": 100 + turn,
        "outputTokens": 10 + turn,
        "cacheReadTokens": turn,
        "requestInputTokens": 1000 + turn,
        "provider": if turn.is_multiple_of(2) { Some("anthropic") } else { None },
        "model": if turn.is_multiple_of(3) { "zai::glm" } else { "claude" },
    })
}

fn transcript(boundaries: &[usize]) -> Vec<Value> {
    let mut entries = Vec::new();
    for turn in 0..30 {
        entries.push(json!({ "role": "user", "content": format!("question {turn}") }));
        entries.push(reply(turn));
        if boundaries.contains(&turn) {
            let context = vec![json!({ "role": "user", "content": format!("kept {turn}") })];
            entries.push(CompactionBoundary::new(context, 2, Some(1)).to_value());
        }
    }
    entries
}

async fn store_with(entries: &[Value]) -> (tempfile::TempDir, SessionStore) {
    let dir = tempfile::tempdir().unwrap();
    let store = SessionStore::new(dir.path().to_path_buf());
    for entry in entries {
        store.append("main", entry).await.unwrap();
    }
    (dir, store)
}

fn expected_summary(entries: &[Value]) -> TranscriptSummary {
    let mut tokens = TokenTotals::default();
    for entry in entries {
        tokens.add(entry);
    }
    TranscriptSummary {
        transcript_len: entries.len(),
        tokens,
        last_assistant: entries
            .iter()
            .rev()
            .find(|entry| entry["role"] == "assistant")
            .cloned(),
        replies: reply_usage(entries),
    }
}

#[tokio::test]
async fn the_summary_adds_up_the_whole_transcript() {
    let entries = transcript(&[10, 20]);
    let (_dir, store) = store_with(&entries).await;
    assert_eq!(
        store.transcript_summary("main").await.unwrap(),
        expected_summary(&entries)
    );

    store.append("main", &reply(99)).await.unwrap();
    let mut grown = entries.clone();
    grown.push(reply(99));
    assert_eq!(
        store.transcript_summary("main").await.unwrap(),
        expected_summary(&grown)
    );
}

#[tokio::test]
async fn the_summary_of_a_missing_session_is_empty() {
    let dir = tempfile::tempdir().unwrap();
    let store = SessionStore::new(dir.path().to_path_buf());
    assert_eq!(
        store.transcript_summary("nobody").await.unwrap(),
        TranscriptSummary::default()
    );
}

#[tokio::test]
async fn the_context_read_from_the_last_boundary_matches_the_full_transcript() {
    for boundaries in [&[][..], &[5], &[5, 18, 29]] {
        let entries = transcript(boundaries);
        let (_dir, store) = store_with(&entries).await;
        let context = store.read_context("main").await.unwrap();
        assert_eq!(context.transcript_len, entries.len());
        assert_eq!(context.messages, model_context(&entries).into_owned());
        let after_boundary = entries
            .iter()
            .rev()
            .take_while(|entry| !is_boundary(entry))
            .count();
        assert_eq!(context.appended, after_boundary);
    }
}

#[tokio::test]
async fn the_context_follows_appends_and_rewrites() {
    let entries = transcript(&[5]);
    let (_dir, store) = store_with(&entries).await;
    store.read_context("main").await.unwrap();

    let context = vec![json!({ "role": "user", "content": "newer" })];
    let boundary = CompactionBoundary::new(context, 4, Some(2)).to_value();
    store.append("main", &boundary).await.unwrap();
    store.append("main", &reply(50)).await.unwrap();
    let all = store.read("main").await.unwrap();
    assert_eq!(
        store.read_context("main").await.unwrap().messages,
        model_context(&all).into_owned()
    );

    store
        .replace_history("main", entries[..7].to_vec())
        .await
        .unwrap();
    let context = store.read_context("main").await.unwrap();
    assert_eq!(context.transcript_len, 7);
    assert_eq!(context.messages, entries[..7].to_vec());
}

#[tokio::test]
async fn limits_only_count_what_follows_the_boundary() {
    let entries = transcript(&[25]);
    let (_dir, store) = store_with(&entries).await;
    let tight = ContextLimits {
        max_messages: 20,
        max_bytes: 10_000,
    };
    let context = store.read_context_bounded("main", tight).await.unwrap();
    assert_eq!(context.messages, model_context(&entries).into_owned());

    let too_tight = ContextLimits {
        max_messages: 2,
        max_bytes: 10_000,
    };
    assert!(store.read_context_bounded("main", too_tight).await.is_err());
}

#[tokio::test]
async fn full_reads_of_one_session_wait_for_each_other() {
    let (_dir, store) = store_with(&transcript(&[])).await;
    let path = store.history_path_for("main");
    let held = full_read_turn(&path).await;

    let store = Arc::new(store);
    let reader = {
        let store = Arc::clone(&store);
        tokio::spawn(async move { store.read("main").await.unwrap().len() })
    };
    tokio::task::yield_now().await;
    assert!(!reader.is_finished(), "the read waits for the turn");

    drop(held);
    assert_eq!(reader.await.unwrap(), 60);
}
