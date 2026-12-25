use {
    super::*,
    crate::compaction::CompactionBoundary,
    serde_json::json,
    std::{io::Write, path::Path, sync::Arc},
};

fn chapter(title: &str) -> Value {
    json!({
        "role": "tool_result",
        "tool_name": "mark_chapter",
        "success": true,
        "arguments": { "title": title },
        "result": { "title": title, "summary": format!("about {title}") },
    })
}

/// A transcript with every kind of entry the UI filters or rewrites.
fn fixture() -> Vec<Value> {
    let mut entries = vec![
        json!({ "role": "user", "content": "start" }),
        chapter("One"),
    ];
    for turn in 0..40 {
        entries.push(json!({ "role": "user", "content": format!("question {turn}") }));
        entries.push(json!({ "role": "assistant", "content": "" }));
        entries.push(json!({ "role": "assistant", "content": "  ", "reasoning": "thinking" }));
        entries.push(json!({
            "role": "tool_result",
            "tool_name": "Bash",
            "success": true,
            "result": { "title": "ls" },
        }));
        entries.push(json!({ "role": "assistant", "content": format!("answer {turn}") }));
        if turn == 15 {
            let context = vec![json!({ "role": "user", "content": "kept" })];
            entries.push(CompactionBoundary::new(context, 30, Some(1)).to_value());
            entries.push(chapter("Two"));
        }
        if turn == 30 {
            entries.push(json!({ "role": "assistant", "content": "", "audio": "voice.ogg" }));
            entries.push(
                json!({ "role": "tool_result", "tool_name": "mark_chapter", "success": false }),
            );
        }
    }
    entries
}

fn write_lines(path: &Path, lines: &[String]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .unwrap();
    for line in lines {
        writeln!(file, "{line}").unwrap();
    }
}

fn as_lines(entries: &[Value]) -> Vec<String> {
    entries.iter().map(Value::to_string).collect()
}

async fn store_with(entries: &[Value]) -> (tempfile::TempDir, SessionStore) {
    let dir = tempfile::tempdir().unwrap();
    let store = SessionStore::new(dir.path().to_path_buf());
    for entry in entries {
        store.append("main", entry).await.unwrap();
    }
    (dir, store)
}

/// Walk the thread back page by page and compare each page with the old path.
async fn assert_same_pages(store: &SessionStore, limit: usize) {
    let all = store.read("main").await.unwrap();
    let mut cursor = None;
    loop {
        let indexed = store.ui_history_page("main", cursor, limit).await.unwrap();
        let expected = page_from_entries(all.clone(), cursor, limit);
        assert_eq!(indexed, expected, "cursor {cursor:?}, limit {limit}");
        let Some(next) = indexed.next_cursor else {
            break;
        };
        cursor = Some(usize::try_from(next).unwrap());
    }
}

#[tokio::test]
async fn pages_match_the_full_parse() {
    let (_dir, store) = store_with(&fixture()).await;
    for limit in [1, 7, 120, 1000] {
        assert_same_pages(&store, limit).await;
    }
}

#[tokio::test]
async fn arbitrary_cursors_match_the_full_parse() {
    let (_dir, store) = store_with(&fixture()).await;
    let all = store.read("main").await.unwrap();
    for cursor in 0..=all.len() + 2 {
        let indexed = store
            .ui_history_page("main", Some(cursor), 5)
            .await
            .unwrap();
        assert_eq!(indexed, page_from_entries(all.clone(), Some(cursor), 5));
    }
}

#[tokio::test]
async fn boundaries_lose_their_context_and_empty_replies_are_hidden() {
    let (_dir, store) = store_with(&fixture()).await;
    let page = store.ui_history_page("main", None, 1000).await.unwrap();
    assert!(
        page.history
            .iter()
            .all(|entry| entry.get("context").is_none())
    );
    let filled = |entry: &Value, field: &str| {
        entry[field]
            .as_str()
            .is_some_and(|text| !text.trim().is_empty())
    };
    assert!(
        page.history
            .iter()
            .filter(|entry| entry["role"] == "assistant")
            .all(|entry| filled(entry, "content")
                || filled(entry, "reasoning")
                || filled(entry, "audio"))
    );
    let titles: Vec<_> = page
        .chapters
        .iter()
        .map(|chapter| chapter["title"].clone())
        .collect();
    assert_eq!(titles, [json!("One"), json!("Two")]);
}

#[tokio::test]
async fn malformed_and_blank_lines_keep_indices_aligned() {
    let dir = tempfile::tempdir().unwrap();
    let store = SessionStore::new(dir.path().to_path_buf());
    let path = store.history_path_for("main");
    let mut lines = as_lines(&fixture()[..20]);
    lines.insert(3, "{not json".to_string());
    lines.insert(7, "   ".to_string());
    lines.insert(9, String::new());
    write_lines(&path, &lines);

    assert_same_pages(&store, 4).await;
}

#[tokio::test]
async fn appended_entries_extend_the_index() {
    let entries = fixture();
    let (_dir, store) = store_with(&entries[..50]).await;
    assert_same_pages(&store, 9).await;

    for entry in &entries[50..] {
        store.append("main", entry).await.unwrap();
    }
    assert_same_pages(&store, 9).await;
}

#[tokio::test]
async fn a_line_still_being_written_waits() {
    let entries = fixture();
    let (_dir, store) = store_with(&entries[..10]).await;
    let path = store.history_path_for("main");
    let before = store.ui_history_page("main", None, 1000).await.unwrap();

    let mut file = std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap();
    write!(file, "{{\"role\":\"user\",\"content\":\"half").unwrap();
    let during = store.ui_history_page("main", None, 1000).await.unwrap();
    assert_eq!(during, before);

    writeln!(file, "\"}}").unwrap();
    assert_same_pages(&store, 1000).await;
}

#[tokio::test]
async fn a_rewrite_rebuilds_the_index() {
    let entries = fixture();
    let (_dir, store) = store_with(&entries).await;
    assert_same_pages(&store, 11).await;

    store
        .replace_history("main", entries[5..60].to_vec())
        .await
        .unwrap();
    assert_same_pages(&store, 11).await;

    store.clear("main").await.unwrap();
    let empty = store.ui_history_page("main", None, 120).await.unwrap();
    assert_eq!(empty, UiHistoryPage::default());
}

#[tokio::test]
async fn an_in_place_rewrite_without_the_store_is_noticed() {
    let entries = fixture();
    let (_dir, store) = store_with(&entries).await;
    assert_same_pages(&store, 13).await;

    // Same file, shorter content, written behind the store's back.
    let path = store.history_path_for("main");
    std::fs::write(&path, "").unwrap();
    write_lines(&path, &as_lines(&entries[..30]));
    assert_same_pages(&store, 13).await;
}

#[tokio::test]
async fn a_file_renamed_over_the_transcript_is_noticed() {
    let entries = fixture();
    let (dir, store) = store_with(&entries[..60]).await;
    assert_same_pages(&store, 17).await;

    // Longer content with a line end at the old size: only the file id differs.
    let staging = dir.path().join("staging.jsonl");
    let mut lines = as_lines(&entries);
    lines.swap(0, 1);
    write_lines(&staging, &lines);
    std::fs::rename(&staging, store.history_path_for("main")).unwrap();
    assert_same_pages(&store, 17).await;
}

#[tokio::test]
async fn a_missing_session_is_an_empty_page() {
    let dir = tempfile::tempdir().unwrap();
    let store = SessionStore::new(dir.path().to_path_buf());
    let page = store.ui_history_page("nobody", None, 120).await.unwrap();
    assert_eq!(page, UiHistoryPage::default());
}

#[tokio::test]
async fn overlapping_requests_share_the_index() {
    let (_dir, store) = store_with(&fixture()).await;
    let store = Arc::new(store);
    let requests = (0..8).map(|_| {
        let store = Arc::clone(&store);
        tokio::spawn(async move { store.ui_history_page("main", None, 20).await.unwrap() })
    });
    let pages: Vec<_> = futures_join_all(requests).await;
    assert!(pages.windows(2).all(|pair| pair[0] == pair[1]));
}

async fn futures_join_all<T: Send + 'static>(
    handles: impl Iterator<Item = tokio::task::JoinHandle<T>>,
) -> Vec<T> {
    let mut results = Vec::new();
    for handle in handles {
        results.push(handle.await.unwrap());
    }
    results
}

#[test]
fn chapters_list_every_marker_with_its_history_index() {
    let entries = vec![
        json!({ "role": "user", "content": "start" }),
        chapter("Exploration"),
        json!({ "role": "assistant", "content": "working" }),
        // A failed chapter call is not a chapter.
        json!({
            "role": "tool_result",
            "tool_name": "mark_chapter",
            "success": false,
            "arguments": { "title": "Broken" },
        }),
        // Another tool is not a chapter.
        json!({ "role": "tool_result", "tool_name": "Bash", "success": true, "result": { "title": "ls" } }),
        json!({
            "role": "tool_result",
            "tool_name": "mark_chapter",
            "success": true,
            "arguments": { "title": "Implementation" },
            "result": { "title": "Implementation", "summary": null },
        }),
    ];
    let chapters = page_from_entries(entries, None, 120).chapters;
    assert_eq!(chapters.len(), 2);
    assert_eq!(chapters[0]["title"], "Exploration");
    assert_eq!(chapters[0]["index"], 1);
    assert_eq!(chapters[0]["summary"], "about Exploration");
    assert_eq!(chapters[1]["title"], "Implementation");
    assert_eq!(chapters[1]["index"], 5);
    assert!(chapters[1]["summary"].is_null());
}

#[test]
fn chapters_survive_pagination_to_the_tail() {
    let mut entries = vec![chapter("Early")];
    for index in 0..200 {
        entries.push(json!({ "role": "user", "content": format!("m{index}") }));
    }
    let page = page_from_entries(entries, None, 120);
    assert!(page.has_more, "the tail is paginated");
    assert!(!page.history.iter().any(|entry| entry["historyIndex"] == 0));
    assert_eq!(page.chapters.len(), 1);
    assert_eq!(page.chapters[0]["title"], "Early");
    assert_eq!(page.chapters[0]["index"], 0);
}

#[test]
fn the_older_cursor_is_the_first_index_unless_it_starts_the_thread() {
    let tail = vec![
        json!({ "role": "user", "historyIndex": 42 }),
        json!({ "role": "assistant", "historyIndex": 43 }),
    ];
    assert_eq!(older_entries_cursor(&tail), Some(42));
    assert_eq!(
        older_entries_cursor(&[json!({ "role": "user", "historyIndex": 0 })]),
        None
    );
    assert_eq!(older_entries_cursor(&[]), None);
    assert_eq!(older_entries_cursor(&[json!({ "role": "user" })]), None);
}
