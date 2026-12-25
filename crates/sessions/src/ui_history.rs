//! The thread the web UI shows, served a page at a time without parsing the
//! whole transcript for each page.
//!
//! The visible entries and chapter markers come from the cached
//! [`crate::transcript_index`], so a page reads only its own lines.

use {
    crate::{Error, Result, store::SessionStore},
    antre_protocol::compaction::display_entry,
    serde_json::Value,
};

/// One page of the thread, newest entries last.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct UiHistoryPage {
    /// Visible entries before the cursor, each with its `historyIndex`.
    pub history: Vec<Value>,
    pub has_more: bool,
    /// `historyIndex` of the first entry of the page, when it is not 0.
    pub next_cursor: Option<u64>,
    /// Visible entries in the whole thread.
    pub total_messages: u64,
    /// Every chapter marker of the thread, whatever page holds it.
    pub chapters: Vec<Value>,
    /// Entries in the full transcript, as [`SessionStore::read`] returns them.
    pub transcript_len: u64,
}

/// What the UI shows of a transcript entry: compaction boundaries without
/// their context, and no empty assistant message.
#[must_use]
pub fn ui_entry(entry: Value) -> Option<Value> {
    let entry = display_entry(entry);
    if entry.get("role").and_then(Value::as_str) == Some("assistant") {
        let filled = |field: &str| {
            entry
                .get(field)
                .and_then(Value::as_str)
                .is_some_and(|text| !text.trim().is_empty())
        };
        if !(filled("content") || filled("reasoning") || filled("audio")) {
            return None;
        }
    }
    Some(entry)
}

/// The chapter a `mark_chapter` result opens, at transcript index `index`.
#[must_use]
pub fn chapter_of(entry: &Value, index: usize) -> Option<Value> {
    if entry.get("role").and_then(Value::as_str) != Some("tool_result")
        || entry.get("tool_name").and_then(Value::as_str) != Some("mark_chapter")
        || entry.get("success").and_then(Value::as_bool) != Some(true)
    {
        return None;
    }
    let field = |name: &str| {
        entry
            .get("result")
            .and_then(|result| result.get(name))
            .or_else(|| entry.get("arguments").and_then(|args| args.get(name)))
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    };
    let title = field("title")?;
    Some(serde_json::json!({
        "index": index,
        "title": title,
        "summary": field("summary"),
    }))
}

fn with_history_index(mut entry: Value, index: usize) -> Value {
    if let Some(object) = entry.as_object_mut() {
        object.insert("historyIndex".to_string(), serde_json::json!(index));
    }
    entry
}

/// The page computed from a transcript already in memory. The indexed path
/// must return exactly this.
#[must_use]
pub fn page_from_entries(
    entries: Vec<Value>,
    cursor: Option<usize>,
    limit: usize,
) -> UiHistoryPage {
    let transcript_len = entries.len() as u64;
    let visible: Vec<(usize, Value)> = entries
        .into_iter()
        .enumerate()
        .filter_map(|(index, entry)| ui_entry(entry).map(|entry| (index, entry)))
        .collect();
    let chapters = visible
        .iter()
        .filter_map(|(index, entry)| chapter_of(entry, *index))
        .collect();
    let total_messages = visible.len() as u64;
    let end = cursor.map_or(visible.len(), |cursor| {
        visible.partition_point(|(index, _)| *index < cursor)
    });
    let start = end.saturating_sub(limit);
    let history: Vec<Value> = visible
        .into_iter()
        .skip(start)
        .take(end - start)
        .map(|(index, entry)| with_history_index(entry, index))
        .collect();
    finish_page(history, total_messages, chapters, transcript_len)
}

/// The cursor of the page before `history`, a run of entries ending the
/// thread: the `historyIndex` of its first entry, when entries precede it.
#[must_use]
pub fn older_entries_cursor(history: &[Value]) -> Option<u64> {
    history
        .first()
        .and_then(|entry| entry.get("historyIndex"))
        .and_then(Value::as_u64)
        .filter(|index| *index > 0)
}

fn finish_page(
    history: Vec<Value>,
    total_messages: u64,
    chapters: Vec<Value>,
    transcript_len: u64,
) -> UiHistoryPage {
    let next_cursor = older_entries_cursor(&history);
    UiHistoryPage {
        history,
        has_more: next_cursor.is_some(),
        next_cursor,
        total_messages,
        chapters,
        transcript_len,
    }
}

impl SessionStore {
    /// A page of the thread the UI shows: the last `limit` visible entries
    /// before transcript index `cursor` (or the end), with the whole thread's
    /// chapters. Only the page's own lines are parsed; see
    /// [`crate::transcript_index`].
    pub async fn ui_history_page(
        &self,
        key: &str,
        cursor: Option<usize>,
        limit: usize,
    ) -> Result<UiHistoryPage> {
        self.with_transcript_index(key, move |index, path| {
            let (visible, total_messages, chapters, transcript_len) =
                index.ui_window(cursor, limit);
            let history = visible
                .iter()
                .map(|slot| {
                    index
                        .read_entry(path, slot.offset, slot.len)
                        .and_then(|entry| ui_entry(entry).ok_or_else(changed))
                        .map(|entry| with_history_index(entry, slot.index))
                })
                .collect::<Result<Vec<_>>>()?;
            Ok(finish_page(
                history,
                total_messages,
                chapters,
                transcript_len,
            ))
        })
        .await
    }
}

fn changed() -> Error {
    Error::message("session history changed while it was read")
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
#[path = "ui_history_tests.rs"]
mod tests;
