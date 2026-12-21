//! A cached index of each transcript, so reads that only need part of it do
//! not parse the whole JSONL file.
//!
//! Built once per file and extended as the file grows, it records the byte
//! offset of the entries the UI shows, the chapter markers, the last
//! compaction boundary, the last assistant reply and the session's token
//! sums. A rewrite of any transcript (`replace_history`, `clear`) drops every
//! index. Callers for one session run one at a time, so overlapping requests
//! share one build instead of each parsing the file.

use std::{
    collections::{BTreeMap, HashMap},
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

use {
    crate::{
        Error, Result,
        compaction::is_boundary,
        store::SessionStore,
        ui_history::{chapter_of, ui_entry},
    },
    serde_json::Value,
};

/// Bumped by every rewrite of a transcript; an index built before it is stale.
static REWRITES: AtomicU64 = AtomicU64::new(0);

/// Called by the store whenever a transcript is rewritten rather than appended to.
pub(crate) fn note_rewrite() {
    REWRITES.fetch_add(1, Ordering::SeqCst);
}

pub(crate) fn rewrites() -> u64 {
    REWRITES.load(Ordering::SeqCst)
}

/// Token counts summed over every entry of a transcript.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TokenTotals {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
}

impl TokenTotals {
    fn add(&mut self, entry: &Value) {
        let field = |name: &str| entry.get(name).and_then(Value::as_u64).unwrap_or(0);
        self.input_tokens += field("inputTokens");
        self.output_tokens += field("outputTokens");
        self.cache_read_tokens += field("cacheReadTokens");
        self.cache_write_tokens += field("cacheWriteTokens");
    }
}

/// Token counts of the assistant replies that name the same provider and model.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReplyUsage {
    /// The reply's `provider` field.
    pub provider: Option<String>,
    /// The reply's `model` field, empty when missing.
    pub model: String,
    /// Replies that reported tokens.
    pub turns: u64,
    pub tokens: TokenTotals,
}

impl TokenTotals {
    #[must_use]
    pub fn total(&self) -> u64 {
        self.input_tokens + self.output_tokens + self.cache_read_tokens + self.cache_write_tokens
    }

    /// The counts of one entry.
    #[must_use]
    pub fn of(entry: &Value) -> Self {
        let mut tokens = Self::default();
        tokens.add(entry);
        tokens
    }
}

/// Group the assistant replies that reported tokens by provider and model.
fn add_reply(replies: &mut BTreeMap<(Option<String>, String), (u64, TokenTotals)>, entry: &Value) {
    let tokens = TokenTotals::of(entry);
    if tokens.total() == 0 {
        return;
    }
    let provider = entry
        .get("provider")
        .and_then(Value::as_str)
        .map(str::to_string);
    let model = entry
        .get("model")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let (turns, sum) = replies.entry((provider, model)).or_default();
    *turns += 1;
    sum.input_tokens += tokens.input_tokens;
    sum.output_tokens += tokens.output_tokens;
    sum.cache_read_tokens += tokens.cache_read_tokens;
    sum.cache_write_tokens += tokens.cache_write_tokens;
}

/// The assistant replies of `entries` grouped as [`TranscriptSummary::replies`].
#[must_use]
pub fn reply_usage(entries: &[Value]) -> Vec<ReplyUsage> {
    let mut replies = BTreeMap::new();
    for entry in entries {
        if entry.get("role").and_then(Value::as_str) == Some("assistant") {
            add_reply(&mut replies, entry);
        }
    }
    collect_replies(&replies)
}

fn collect_replies(
    replies: &BTreeMap<(Option<String>, String), (u64, TokenTotals)>,
) -> Vec<ReplyUsage> {
    replies
        .iter()
        .map(|((provider, model), (turns, tokens))| ReplyUsage {
            provider: provider.clone(),
            model: model.clone(),
            turns: *turns,
            tokens: *tokens,
        })
        .collect()
}

/// What a whole transcript adds up to, without its entries.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TranscriptSummary {
    /// Entries in the full transcript, as [`SessionStore::read`] returns them.
    pub transcript_len: usize,
    pub tokens: TokenTotals,
    /// The last entry with the `assistant` role.
    pub last_assistant: Option<Value>,
    /// Token counts of the assistant replies, by provider and model.
    pub replies: Vec<ReplyUsage>,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct LineSlot {
    /// Transcript index of the entry.
    pub index: usize,
    pub offset: u64,
    pub len: u64,
}

/// A user message of a transcript, read through its index.
#[derive(Debug, Clone, PartialEq)]
pub struct UserTurnEntry {
    pub index: usize,
    pub message: Value,
    /// Run ids seen from this message up to the next user message.
    pub run_ids: Vec<String>,
}

/// A user message and the run ids seen from it up to the next one.
#[derive(Debug, Clone)]
pub(crate) struct UserTurn {
    pub slot: LineSlot,
    pub run_ids: Vec<String>,
}

#[derive(Debug, Default)]
pub(crate) struct TranscriptIndex {
    rewrites: u64,
    /// The file the index describes; a file renamed over it is another one.
    file_id: Option<(u64, u64)>,
    /// Bytes indexed: the end of the last complete line read.
    indexed_bytes: u64,
    transcript_len: usize,
    /// Byte offset and length of every entry, by transcript index.
    spans: Vec<(u64, u64)>,
    visible: Vec<LineSlot>,
    chapters: Vec<Value>,
    last_boundary: Option<LineSlot>,
    last_assistant: Option<LineSlot>,
    users: Vec<UserTurn>,
    tokens: TokenTotals,
    replies: BTreeMap<(Option<String>, String), (u64, TokenTotals)>,
}

impl TranscriptIndex {
    /// Bring the index up to date with `path`, reading only what was appended
    /// since the last call unless the file was rewritten.
    pub(crate) fn refresh(&mut self, path: &Path) -> Result<()> {
        let rewrites = rewrites();
        let (len, file_id) = match std::fs::metadata(path) {
            Ok(metadata) => (metadata.len(), file_id(&metadata)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (0, None),
            Err(error) => return Err(error.into()),
        };
        if rewrites != self.rewrites
            || (self.indexed_bytes > 0 && file_id != self.file_id)
            || len < self.indexed_bytes
            || !self.ends_a_line(path)?
        {
            *self = Self {
                rewrites,
                ..Self::default()
            };
        }
        self.file_id = file_id;
        if len == self.indexed_bytes {
            return Ok(());
        }

        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(self.indexed_bytes))?;
        let mut reader = BufReader::new(file);
        let mut line = Vec::new();
        loop {
            line.clear();
            let read = reader.read_until(b'\n', &mut line)? as u64;
            // A line still being written is indexed on a later call.
            if read == 0 || line.last() != Some(&b'\n') {
                break;
            }
            let offset = self.indexed_bytes;
            self.indexed_bytes += read;
            let Some(entry) = parse_line(&line) else {
                continue;
            };
            let slot = LineSlot {
                index: self.transcript_len,
                offset,
                len: read,
            };
            self.transcript_len += 1;
            self.spans.push((offset, read));
            self.tokens.add(&entry);
            if is_boundary(&entry) {
                self.last_boundary = Some(slot);
            }
            if entry.get("role").and_then(Value::as_str) == Some("assistant") {
                self.last_assistant = Some(slot);
                add_reply(&mut self.replies, &entry);
            }
            self.note_turn(slot, &entry);
            let Some(entry) = ui_entry(entry) else {
                continue;
            };
            if let Some(chapter) = chapter_of(&entry, slot.index) {
                self.chapters.push(chapter);
            }
            self.visible.push(slot);
        }
        Ok(())
    }

    fn note_turn(&mut self, slot: LineSlot, entry: &Value) {
        let run_id = entry
            .get("run_id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty());
        if entry.get("role").and_then(Value::as_str) == Some("user") {
            self.users.push(UserTurn {
                slot,
                run_ids: run_id.map(str::to_string).into_iter().collect(),
            });
            return;
        }
        if let (Some(turn), Some(run_id)) = (self.users.last_mut(), run_id)
            && !turn.run_ids.iter().any(|id| id == run_id)
        {
            turn.run_ids.push(run_id.to_string());
        }
    }

    /// Number of entries, as [`SessionStore::read`] would return them.
    pub(crate) fn len(&self) -> usize {
        self.transcript_len
    }

    /// Byte offset where entry `index` starts; the end of the indexed lines
    /// for `index == len()`.
    pub(crate) fn byte_start(&self, index: usize) -> u64 {
        self.spans
            .get(index)
            .map_or(self.indexed_bytes, |(offset, _)| *offset)
    }

    /// Byte offset and length of entries `range`, by transcript index.
    pub(crate) fn spans(&self, range: std::ops::Range<usize>) -> &[(u64, u64)] {
        self.spans.get(range).unwrap_or_default()
    }

    pub(crate) fn entry(&self, path: &Path, index: usize) -> Result<Value> {
        let (offset, len) = self.spans.get(index).copied().ok_or_else(changed)?;
        self.read_entry(path, offset, len)
    }

    pub(crate) fn users(&self) -> &[UserTurn] {
        &self.users
    }

    pub(crate) fn is_user(&self, index: usize) -> bool {
        self.users
            .binary_search_by_key(&index, |turn| turn.slot.index)
            .is_ok()
    }

    /// User messages after entry `index`.
    pub(crate) fn users_after(&self, index: usize) -> usize {
        self.users.len() - self.users.partition_point(|turn| turn.slot.index <= index)
    }

    /// Whether the byte before `indexed_bytes` is still a line end, a cheap
    /// check that the indexed part was not rewritten in place.
    fn ends_a_line(&self, path: &Path) -> Result<bool> {
        if self.indexed_bytes == 0 {
            return Ok(true);
        }
        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(self.indexed_bytes - 1))?;
        let mut byte = [0u8; 1];
        file.read_exact(&mut byte)?;
        Ok(byte[0] == b'\n')
    }

    /// The visible entries before transcript index `cursor` (or the end), at
    /// most `limit`, with the totals a UI page reports.
    pub fn ui_window(
        &self,
        cursor: Option<usize>,
        limit: usize,
    ) -> (&[LineSlot], u64, Vec<Value>, u64) {
        let end = cursor.map_or(self.visible.len(), |cursor| {
            self.visible.partition_point(|slot| slot.index < cursor)
        });
        let start = end.saturating_sub(limit);
        (
            &self.visible[start..end],
            self.visible.len() as u64,
            self.chapters.clone(),
            self.transcript_len as u64,
        )
    }

    /// The last `count` entries of the transcript, oldest first.
    pub fn tail(&self, path: &Path, count: usize) -> Result<Vec<Value>> {
        let start = self.spans.len().saturating_sub(count);
        self.spans[start..]
            .iter()
            .map(|(offset, len)| self.read_entry(path, *offset, *len))
            .collect()
    }

    /// Where reading what the model sees can start: the last boundary's byte
    /// offset and transcript index, or the start of the file.
    pub fn context_start(&self) -> (u64, usize) {
        self.last_boundary
            .map_or((0, 0), |slot| (slot.offset, slot.index))
    }

    pub fn read_entry(&self, path: &Path, offset: u64, len: u64) -> Result<Value> {
        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(offset))?;
        let mut line = vec![0u8; usize::try_from(len).map_err(|_| changed())?];
        file.read_exact(&mut line)?;
        parse_line(&line).ok_or_else(changed)
    }

    fn summary(&self, path: &Path) -> Result<TranscriptSummary> {
        let last_assistant = self
            .last_assistant
            .map(|slot| self.read_entry(path, slot.offset, slot.len))
            .transpose()?;
        Ok(TranscriptSummary {
            transcript_len: self.transcript_len,
            tokens: self.tokens,
            last_assistant,
            replies: collect_replies(&self.replies),
        })
    }
}

#[cfg(unix)]
fn file_id(metadata: &std::fs::Metadata) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    Some((metadata.dev(), metadata.ino()))
}

#[cfg(not(unix))]
fn file_id(_metadata: &std::fs::Metadata) -> Option<(u64, u64)> {
    None
}

fn changed() -> Error {
    Error::message("session history changed while it was read")
}

/// The same lines [`SessionStore::read`] keeps: trimmed, non-empty, valid JSON.
fn parse_line(line: &[u8]) -> Option<Value> {
    let text = std::str::from_utf8(line).ok()?.trim();
    if text.is_empty() {
        return None;
    }
    serde_json::from_str(text).ok()
}

// ── Cache ────────────────────────────────────────────────────────────────────

/// Sessions whose index is kept; each costs ~40 bytes per transcript entry.
const CACHE_CAPACITY: usize = 32;

type Slot = Arc<tokio::sync::Mutex<TranscriptIndex>>;

#[derive(Default)]
struct IndexCache {
    slots: HashMap<PathBuf, (Slot, u64)>,
    clock: u64,
}

static CACHE: LazyLock<Mutex<IndexCache>> = LazyLock::new(Mutex::default);

fn cache_slot(path: &Path) -> Slot {
    let mut cache = CACHE.lock().unwrap_or_else(|error| error.into_inner());
    cache.clock += 1;
    let clock = cache.clock;
    if let Some((slot, used)) = cache.slots.get_mut(path) {
        *used = clock;
        return Arc::clone(slot);
    }
    if cache.slots.len() >= CACHE_CAPACITY
        && let Some(oldest) = cache
            .slots
            .iter()
            .min_by_key(|(_, (_, used))| *used)
            .map(|(path, _)| path.clone())
    {
        cache.slots.remove(&oldest);
    }
    let slot = Slot::default();
    cache
        .slots
        .insert(path.to_path_buf(), (Arc::clone(&slot), clock));
    slot
}

/// Hold `path`'s index while reading the whole transcript, so full reads of
/// one session run one at a time instead of each holding a parsed copy, or
/// while rewriting it, so no read through the index sees it half way.
pub(crate) async fn full_read_turn(path: &Path) -> tokio::sync::OwnedMutexGuard<TranscriptIndex> {
    cache_slot(path).lock_owned().await
}

impl SessionStore {
    /// Run `read` on the up-to-date index of `key`'s transcript, on a blocking
    /// thread, while no other caller uses that index. A read that finds the
    /// file changed under it is retried once on a rebuilt index.
    pub(crate) async fn with_transcript_index<T, F>(&self, key: &str, read: F) -> Result<T>
    where
        T: Send + 'static,
        F: Fn(&TranscriptIndex, &Path) -> Result<T> + Send + 'static,
    {
        self.ensure_migrated(key).await?;
        let path = self.path_for(key);
        let mut index = cache_slot(&path).lock_owned().await;
        tokio::task::spawn_blocking(move || {
            index.refresh(&path)?;
            let before = rewrites();
            match read(&index, &path) {
                Ok(value) if rewrites() == before => Ok(value),
                _ => {
                    *index = TranscriptIndex::default();
                    index.refresh(&path)?;
                    read(&index, &path)
                },
            }
        })
        .await?
    }

    /// Every user message with its transcript index and the run ids seen
    /// from it up to the next one, and the transcript's entry count.
    pub async fn user_turns(&self, key: &str) -> Result<(Vec<UserTurnEntry>, usize)> {
        self.with_transcript_index(key, |index, path| {
            let turns = index
                .users()
                .iter()
                .map(|turn| {
                    Ok(UserTurnEntry {
                        index: turn.slot.index,
                        message: index.read_entry(path, turn.slot.offset, turn.slot.len)?,
                        run_ids: turn.run_ids.clone(),
                    })
                })
                .collect::<Result<Vec<_>>>()?;
            Ok((turns, index.len()))
        })
        .await
    }

    /// Entry count, token sums and last assistant reply of a transcript,
    /// without keeping its entries in memory.
    pub async fn transcript_summary(&self, key: &str) -> Result<TranscriptSummary> {
        self.with_transcript_index(key, |index, path| index.summary(path))
            .await
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
#[path = "transcript_index_tests.rs"]
mod tests;
