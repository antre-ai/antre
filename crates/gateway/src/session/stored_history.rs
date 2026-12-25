//! What `sessions.resolve` and the session list need of a stored transcript,
//! read without loading the whole transcript into memory.

use std::ops::ControlFlow;

use {antre_sessions::store::SessionStore, serde_json::Value};

use super::{
    PREVIEW_TARGET_CHARS, UI_HISTORY_MAX_BYTES, UI_HISTORY_MIN_MESSAGES, UI_HISTORY_TRIM_STEP,
    extract_preview, message_text,
};

/// Visible entries read per page while walking back from the end.
const PAGE: usize = 500;

/// [`extract_preview`] of a stored session, reading only the messages the
/// preview is made of.
pub(super) async fn stored_preview(
    store: &SessionStore,
    key: &str,
) -> antre_sessions::Result<Option<String>> {
    let (head, _) = store
        .scan(key, (Vec::new(), 0usize), |(head, combined), message| {
            let role = message.get("role").and_then(Value::as_str).unwrap_or("");
            if role != "user" && role != "assistant" {
                return ControlFlow::Continue(());
            }
            let Some(text) = message_text(&message) else {
                return ControlFlow::Continue(());
            };
            if *combined > 0 {
                *combined += " — ".len();
            }
            *combined += text.len();
            head.push(message);
            if *combined >= PREVIEW_TARGET_CHARS {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        })
        .await?;
    Ok(extract_preview(&head))
}

/// `trim_ui_history(filter_ui_history(read()))` of a stored session: the
/// newest visible entries within [`UI_HISTORY_MAX_BYTES`], and how many older
/// ones were dropped. Pages are read back from the end only until the budget
/// is exceeded; every older entry would be dropped anyway.
pub(super) async fn stored_ui_history(
    store: &SessionStore,
    key: &str,
) -> antre_sessions::Result<(Vec<Value>, usize)> {
    let mut tail: Vec<Value> = Vec::new();
    let mut sizes: Vec<usize> = Vec::new();
    let mut bytes = 0usize;
    let mut cursor = None;
    let total = loop {
        let page = store.ui_history_page(key, cursor, PAGE).await?;
        let page_sizes: Vec<usize> = page.history.iter().map(json_len).collect();
        bytes += page_sizes.iter().sum::<usize>();
        sizes.splice(0..0, page_sizes);
        tail.splice(0..0, page.history);
        let enough = bytes > UI_HISTORY_MAX_BYTES && tail.len() >= UI_HISTORY_MIN_MESSAGES;
        match page.next_cursor {
            Some(next) if !enough => cursor = usize::try_from(next).ok(),
            _ => break usize::try_from(page.total_messages).unwrap_or(usize::MAX),
        }
    };
    let dropped = dropped_count(total, total.saturating_sub(tail.len()), &sizes);
    let unread = total.saturating_sub(tail.len());
    Ok((
        tail.split_off(dropped.saturating_sub(unread).min(tail.len())),
        dropped,
    ))
}

/// The entries `trim_ui_history` drops from the front of `total` entries, of
/// which the first `unread` were not read: they are only reached when the
/// read tail already exceeds the budget, so any suffix holding them does too.
fn dropped_count(total: usize, unread: usize, sizes: &[usize]) -> usize {
    if total == 0 {
        return 0;
    }
    let suffix_size = |start: usize| -> usize {
        if start < unread {
            return usize::MAX;
        }
        let kept = &sizes[start - unread..];
        2 + kept.iter().sum::<usize>() + kept.len().saturating_sub(1)
    };
    let mut dropped = 0usize;
    loop {
        let len = total - dropped;
        if suffix_size(dropped) <= UI_HISTORY_MAX_BYTES || len <= UI_HISTORY_MIN_MESSAGES {
            break;
        }
        let removable = len.saturating_sub(UI_HISTORY_MIN_MESSAGES);
        if removable == 0 {
            break;
        }
        dropped += removable.min(UI_HISTORY_TRIM_STEP);
    }
    dropped
}

fn json_len(value: &Value) -> usize {
    serde_json::to_vec(value).map_or(0, |bytes| bytes.len())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {
        super::{
            super::{filter_ui_history, trim_ui_history},
            *,
        },
        serde_json::json,
    };

    async fn store_with(entries: &[Value]) -> (tempfile::TempDir, SessionStore) {
        let dir = tempfile::tempdir().unwrap();
        let store = SessionStore::new(dir.path().to_path_buf());
        for entry in entries {
            store.append("main", entry).await.unwrap();
        }
        (dir, store)
    }

    async fn assert_same_as_full_read(entries: &[Value]) {
        let (_dir, store) = store_with(entries).await;
        let full = store.read("main").await.unwrap();
        let expected = trim_ui_history(filter_ui_history(full.clone()));
        assert_eq!(stored_ui_history(&store, "main").await.unwrap(), expected);
        assert_eq!(
            stored_preview(&store, "main").await.unwrap(),
            extract_preview(&full)
        );
    }

    fn turns(count: usize, content_len: usize) -> Vec<Value> {
        (0..count)
            .flat_map(|turn| {
                [
                    json!({ "role": "user", "content": format!("q{turn} {}", "x".repeat(content_len)) }),
                    json!({ "role": "assistant", "content": "" }),
                    json!({ "role": "assistant", "content": format!("a{turn}") }),
                ]
            })
            .collect()
    }

    #[tokio::test]
    async fn a_small_session_is_kept_whole() {
        assert_same_as_full_read(&turns(30, 10)).await;
    }

    #[tokio::test]
    async fn a_large_session_drops_the_same_entries() {
        // ~4 MB of visible entries: well past the 2 MB budget.
        assert_same_as_full_read(&turns(400, 10_000)).await;
    }

    #[tokio::test]
    async fn huge_entries_keep_the_minimum_count() {
        // Fewer than the minimum fit in the budget.
        assert_same_as_full_read(&turns(200, 60_000)).await;
    }

    #[tokio::test]
    async fn a_trimmed_history_points_at_the_entries_it_dropped() {
        let (_dir, store) = store_with(&turns(400, 10_000)).await;
        let (history, dropped) = stored_ui_history(&store, "main").await.unwrap();
        assert!(dropped > 0);
        let cursor = antre_sessions::ui_history::older_entries_cursor(&history).unwrap();
        assert_eq!(history[0]["historyIndex"].as_u64(), Some(cursor));
        let older = store
            .ui_history_page("main", usize::try_from(cursor).ok(), 100)
            .await
            .unwrap();
        let last_older = older.history.last().unwrap()["historyIndex"]
            .as_u64()
            .unwrap();
        assert!(last_older < cursor);

        let (_dir, store) = store_with(&turns(30, 10)).await;
        let (history, _) = stored_ui_history(&store, "main").await.unwrap();
        assert_eq!(
            antre_sessions::ui_history::older_entries_cursor(&history),
            None
        );
    }

    #[tokio::test]
    async fn an_empty_session_has_no_history_or_preview() {
        assert_same_as_full_read(&[]).await;
    }

    #[tokio::test]
    async fn the_preview_skips_tool_results_and_stops_early() {
        let mut entries = vec![json!({ "role": "tool_result", "content": "ignored" })];
        entries.extend(turns(50, 5));
        assert_same_as_full_read(&entries).await;
    }
}
