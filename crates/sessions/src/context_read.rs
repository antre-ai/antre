//! Reading what the model sees of a session, and appending compaction
//! boundaries. The transcript itself stays append-only; see
//! [`crate::compaction`].

use std::{
    fs::{File, OpenOptions},
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::Path,
};

use {
    crate::{
        Error, Result,
        compaction::{
            CompactionBoundary, ModelContextBuilder, context_fingerprint, is_boundary,
            model_context,
        },
        store::SessionStore,
    },
    fd_lock::RwLock,
    serde_json::Value,
};

/// What the model sees of a session, with the transcript length so callers
/// can still name transcript entries by index.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SessionContext {
    /// Entries in the full transcript, as [`SessionStore::read`] returns them.
    pub transcript_len: usize,
    /// How many of `messages`, at the end, are transcript entries after the
    /// last boundary rather than part of its context.
    pub appended: usize,
    /// The last boundary's context followed by the entries after it.
    pub messages: Vec<Value>,
}

/// Caps on the part of a session the model sees: entries and JSONL bytes from
/// the last boundary on. Entries before it are streamed past, not kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ContextLimits {
    pub max_messages: usize,
    pub max_bytes: usize,
}

impl SessionStore {
    /// What the model sees of a session.
    pub async fn read_context(&self, key: &str) -> Result<SessionContext> {
        self.read_context_with(key, None).await
    }

    /// [`Self::read_context`], failing when the model context exceeds `limits`.
    pub async fn read_context_bounded(
        &self,
        key: &str,
        limits: ContextLimits,
    ) -> Result<SessionContext> {
        self.read_context_with(key, Some(limits)).await
    }

    async fn read_context_with(
        &self,
        key: &str,
        limits: Option<ContextLimits>,
    ) -> Result<SessionContext> {
        // The context starts at the last boundary: everything before it is
        // replaced by the boundary's own context, so it is not even read.
        self.with_transcript_index(key, move |index, path| {
            let (offset, transcript_len) = index.context_start();
            read_context_file(path, offset, transcript_len, limits)
        })
        .await
    }

    /// Append a compaction boundary and return its transcript index. Entries
    /// appended since the compaction read the session (past
    /// `boundary.compacted_messages`) join the boundary's context, so a turn
    /// that landed meanwhile is not lost.
    pub async fn append_compaction(
        &self,
        key: &str,
        boundary: CompactionBoundary,
    ) -> Result<usize> {
        self.ensure_migrated(key).await?;
        let path = self.path_for(key);
        tokio::task::spawn_blocking(move || append_compaction_file(&path, boundary, None)).await?
    }

    /// [`Self::append_compaction`], failing with [`Error::StaleCompaction`]
    /// when what the boundary replaces is no longer the context `fingerprint`
    /// was taken from: an edit, a rewind, a clear or another compaction.
    pub async fn append_compaction_if_current(
        &self,
        key: &str,
        boundary: CompactionBoundary,
        fingerprint: u64,
    ) -> Result<usize> {
        self.ensure_migrated(key).await?;
        let path = self.path_for(key);
        tokio::task::spawn_blocking(move || {
            append_compaction_file(&path, boundary, Some(fingerprint))
        })
        .await?
    }
}

/// Read what the model sees, from byte `offset`, which holds transcript entry
/// `transcript_len` (the start of the file, or the last boundary).
fn read_context_file(
    path: &Path,
    offset: u64,
    mut transcript_len: usize,
    limits: Option<ContextLimits>,
) -> Result<SessionContext> {
    if !path.exists() {
        return Ok(SessionContext::default());
    }
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(offset))?;
    let mut reader = BufReader::new(file);
    let line_cap = limits.map_or(u64::MAX, |limits| limits.max_bytes as u64 + 1);
    let mut builder = ModelContextBuilder::default();
    let mut appended = 0usize;
    let mut bytes_since_boundary = 0usize;
    let mut overflow: Option<Error> = None;
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = reader
            .by_ref()
            .take(line_cap)
            .read_until(b'\n', &mut line)?;
        if read == 0 {
            break;
        }
        if read as u64 == line_cap && line.last() != Some(&b'\n') {
            reader.skip_until(b'\n')?;
            transcript_len += 1;
            overflow = Some(bytes_overflow(limits));
            builder = ModelContextBuilder::default();
            continue;
        }
        let Some(entry) = parse_line(&line) else {
            continue;
        };
        transcript_len += 1;
        let boundary = is_boundary(&entry);
        appended = if boundary {
            0
        } else {
            appended + 1
        };
        if boundary {
            bytes_since_boundary = 0;
            overflow = None;
        } else if overflow.is_some() {
            continue;
        }
        bytes_since_boundary = bytes_since_boundary.saturating_add(read);
        builder.push(entry);
        let Some(limits) = limits else {
            continue;
        };
        if bytes_since_boundary > limits.max_bytes {
            overflow = Some(bytes_overflow(Some(limits)));
        } else if builder.len() > limits.max_messages {
            overflow = Some(Error::message(format!(
                "session context exceeds {} messages",
                limits.max_messages
            )));
        }
        if overflow.is_some() {
            builder = ModelContextBuilder::default();
        }
    }
    if let Some(error) = overflow {
        return Err(error);
    }
    Ok(SessionContext {
        transcript_len,
        appended,
        messages: builder.finish(),
    })
}

fn bytes_overflow(limits: Option<ContextLimits>) -> Error {
    let max_bytes = limits.map_or(usize::MAX, |limits| limits.max_bytes);
    Error::message(format!("session context exceeds {max_bytes} bytes"))
}

fn parse_line(line: &[u8]) -> Option<Value> {
    let text = match std::str::from_utf8(line) {
        Ok(text) => text.trim(),
        Err(error) => {
            tracing::warn!(%error, "skipping non-UTF-8 JSONL line");
            return None;
        },
    };
    if text.is_empty() {
        return None;
    }
    serde_json::from_str(text)
        .inspect_err(|error| tracing::warn!(%error, "skipping malformed JSONL line"))
        .ok()
}

fn append_compaction_file(
    path: &Path,
    mut boundary: CompactionBoundary,
    fingerprint: Option<u64>,
) -> Result<usize> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file = OpenOptions::new()
        .create(true)
        .read(true)
        .append(true)
        .open(path)?;
    let mut lock = RwLock::new(file);
    let mut guard = lock
        .write()
        .map_err(|error| Error::lock_failed(error.to_string()))?;
    let mut contents = String::new();
    (&*guard).read_to_string(&mut contents)?;
    let entries: Vec<Value> = contents
        .lines()
        .filter_map(|line| parse_line(line.as_bytes()))
        .collect();
    let covered = usize::try_from(boundary.compacted_messages).unwrap_or(usize::MAX);
    if let Some(expected) = fingerprint {
        let Some((before, late)) = entries.split_at_checked(covered) else {
            return Err(Error::StaleCompaction);
        };
        if late.iter().any(is_boundary) || context_fingerprint(&model_context(before)) != expected {
            return Err(Error::StaleCompaction);
        }
    }
    if let Some(late) = entries.get(covered..) {
        boundary.context.extend(late.iter().cloned());
    }
    boundary.compacted_messages = u32::try_from(entries.len()).unwrap_or(u32::MAX);
    let line = serde_json::to_string(&boundary.to_value())?;
    writeln!(*guard, "{line}")?;
    Ok(entries.len())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    fn temp_store() -> (SessionStore, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let store = SessionStore::new(dir.path().to_path_buf());
        (store, dir)
    }

    fn message(role: &str, content: &str) -> Value {
        json!({"role": role, "content": content})
    }

    fn summary(body: &str) -> Value {
        message("user", &format!("[Conversation Summary]\n\n{body}"))
    }

    async fn seed(store: &SessionStore, entries: &[Value]) {
        for entry in entries {
            store.append("main", entry).await.unwrap();
        }
    }

    #[tokio::test]
    async fn compaction_appends_and_keeps_every_earlier_entry() {
        let (store, _dir) = temp_store();
        let before = vec![message("user", "one"), message("assistant", "two")];
        seed(&store, &before).await;

        store
            .append_compaction(
                "main",
                CompactionBoundary::new(vec![summary("s")], 2, Some(1)),
            )
            .await
            .unwrap();

        let transcript = store.read("main").await.unwrap();
        assert_eq!(transcript.len(), 3);
        assert_eq!(transcript[..2], before[..]);
        assert_eq!(transcript[2]["role"], "compaction");
        assert_eq!(transcript[2]["summary"], "s");
    }

    #[tokio::test]
    async fn context_is_read_from_the_last_boundary() {
        let (store, _dir) = temp_store();
        seed(&store, &[
            message("user", "old"),
            message("assistant", "old"),
        ])
        .await;
        store
            .append_compaction(
                "main",
                CompactionBoundary::new(vec![summary("first")], 2, None),
            )
            .await
            .unwrap();
        seed(&store, &[message("user", "middle")]).await;
        store
            .append_compaction(
                "main",
                CompactionBoundary::new(vec![summary("second")], 4, None),
            )
            .await
            .unwrap();
        seed(&store, &[message("user", "new")]).await;

        let context = store.read_context("main").await.unwrap();
        assert_eq!(context.transcript_len, 6);
        assert_eq!(context.appended, 1);
        assert_eq!(context.messages, vec![
            summary("second"),
            message("user", "new")
        ]);
    }

    #[tokio::test]
    async fn indices_name_the_same_entries_after_compaction() {
        let (store, _dir) = temp_store();
        seed(&store, &[
            message("user", "a"),
            message("assistant", "b"),
            message("user", "c"),
        ])
        .await;
        let before = store.read("main").await.unwrap();

        store
            .append_compaction("main", CompactionBoundary::new(vec![summary("s")], 3, None))
            .await
            .unwrap();
        seed(&store, &[message("assistant", "d")]).await;

        let after = store.read("main").await.unwrap();
        for (index, entry) in before.iter().enumerate() {
            assert_eq!(&after[index], entry, "index {index} moved");
        }
        assert_eq!(after[4], message("assistant", "d"));
    }

    #[tokio::test]
    async fn entries_appended_during_compaction_join_its_context() {
        let (store, _dir) = temp_store();
        seed(&store, &[message("user", "a"), message("assistant", "b")]).await;
        // The compaction read two entries; a turn landed before it finished.
        seed(&store, &[message("user", "late")]).await;
        let index = store
            .append_compaction("main", CompactionBoundary::new(vec![summary("s")], 2, None))
            .await
            .unwrap();
        assert_eq!(index, 3);

        let context = store.read_context("main").await.unwrap();
        assert_eq!(context.messages, vec![
            summary("s"),
            message("user", "late")
        ]);
        let transcript = store.read("main").await.unwrap();
        assert_eq!(transcript[3]["compacted_messages"], 3);
    }

    #[tokio::test]
    async fn a_checked_compaction_accepts_late_entries_only() {
        let (store, _dir) = temp_store();
        let entries = [message("user", "a"), message("assistant", "b")];
        seed(&store, &entries).await;
        let boundary = || CompactionBoundary::new(vec![summary("s")], 2, None);
        let fingerprint = context_fingerprint(&entries);

        seed(&store, &[message("user", "late")]).await;
        let index = store
            .append_compaction_if_current("main", boundary(), fingerprint)
            .await
            .unwrap();
        assert_eq!(index, 3);

        // The second writer read the session before the first boundary landed.
        assert!(matches!(
            store
                .append_compaction_if_current("main", boundary(), fingerprint)
                .await,
            Err(Error::StaleCompaction)
        ));
        assert_eq!(store.read("main").await.unwrap().len(), 4);
    }

    #[tokio::test]
    async fn a_checked_compaction_refuses_an_edited_or_cleared_session() {
        let (store, _dir) = temp_store();
        let entries = [message("user", "a"), message("assistant", "b")];
        let fingerprint = context_fingerprint(&entries);
        let boundary = || CompactionBoundary::new(vec![summary("s")], 2, None);

        assert!(matches!(
            store
                .append_compaction_if_current("main", boundary(), fingerprint)
                .await,
            Err(Error::StaleCompaction)
        ));
        assert!(store.read("main").await.unwrap().is_empty());

        seed(&store, &[
            message("user", "a"),
            message("assistant", "edited"),
        ])
        .await;
        assert!(matches!(
            store
                .append_compaction_if_current("main", boundary(), fingerprint)
                .await,
            Err(Error::StaleCompaction)
        ));
        assert_eq!(store.read("main").await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn legacy_compacted_session_is_its_own_context() {
        let (store, _dir) = temp_store();
        let legacy = vec![summary("old"), message("assistant", "kept")];
        seed(&store, &legacy).await;

        let context = store.read_context("main").await.unwrap();
        assert_eq!(context.messages, legacy);
        assert_eq!(context.transcript_len, 2);
        assert_eq!(context.appended, 2);
    }

    #[tokio::test]
    async fn bounds_apply_to_the_context_not_the_transcript() {
        let (store, _dir) = temp_store();
        let long = "x".repeat(200);
        seed(&store, &[
            message("user", &long),
            message("assistant", &long),
            message("user", &long),
        ])
        .await;
        let limits = ContextLimits {
            max_messages: 2,
            max_bytes: 300,
        };
        assert!(store.read_context_bounded("main", limits).await.is_err());

        store
            .append_compaction("main", CompactionBoundary::new(vec![summary("s")], 3, None))
            .await
            .unwrap();
        seed(&store, &[message("user", "next")]).await;

        let context = store.read_context_bounded("main", limits).await.unwrap();
        assert_eq!(context.transcript_len, 5);
        assert_eq!(context.messages, vec![
            summary("s"),
            message("user", "next")
        ]);
    }

    #[tokio::test]
    async fn message_bound_still_fails_after_the_boundary() {
        let (store, _dir) = temp_store();
        store
            .append_compaction("main", CompactionBoundary::new(vec![summary("s")], 0, None))
            .await
            .unwrap();
        seed(&store, &[message("user", "a"), message("user", "b")]).await;
        let limits = ContextLimits {
            max_messages: 2,
            max_bytes: 10_000,
        };
        let error = store
            .read_context_bounded("main", limits)
            .await
            .unwrap_err();
        assert!(error.to_string().contains("2 messages"));
    }

    #[tokio::test]
    async fn missing_session_has_an_empty_context() {
        let (store, _dir) = temp_store();
        assert_eq!(
            store.read_context("none").await.unwrap(),
            SessionContext::default()
        );
    }
}
