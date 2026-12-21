//! Message versions: the earlier branches of a conversation kept when a
//! message is edited or a reply regenerated (rewound), so the user can switch
//! back to them in the same session.
//!
//! The history file always holds the active branch, so the agent, channels
//! and forks only ever see that one. The other branches live in
//! `session_versions`, one row per version and divergence point (`anchor`).
//! A stored branch carries the versions diverging further down inside it, so
//! switching swaps the whole downstream tree. See `docs/src/web-chat.md`.
//!
//! Branches are copied between the transcript and the database as raw JSON
//! text, through the transcript index, so a long conversation is never parsed
//! whole. A version operation holds the transcript index from start to end:
//! reads of the session wait for it instead of seeing the file half rewritten.

use {
    serde::Serialize,
    serde_json::{Value, value::RawValue},
    sha2::{Digest, Sha256},
    std::{
        borrow::Cow,
        collections::HashMap,
        path::{Path, PathBuf},
        time::{SystemTime, UNIX_EPOCH},
    },
    tokio::sync::OwnedMutexGuard,
};

use crate::{
    Error, Result,
    store::SessionStore,
    transcript_index::{TranscriptIndex, full_read_turn},
};

#[path = "version_rows.rs"]
mod rows;

use rows::{RowMeta, StoredRow};

/// The versions of one divergence point, as shown to the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionGroup {
    /// History index of the first message that differs between versions.
    pub anchor: usize,
    /// Version ids in creation order; the user sees them as 1..=len.
    pub positions: Vec<u32>,
    /// The version in the history.
    pub active: u32,
    /// When the active version starts with a user message: how many user
    /// messages follow it, so clients can match it without a history index.
    pub user_rank_from_end: Option<usize>,
}

/// What the client saw at the message it rewinds to. A truncation whose
/// anchor no longer matches is refused, so a stale or partial view of the
/// conversation cannot cut it at the wrong place.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TruncateCheck {
    /// `created_at` of the message at `keep`.
    pub created_at: Option<i64>,
    /// `role` of the message at `keep`.
    pub role: Option<String>,
    /// User messages after the message at `keep` (0 for a regeneration).
    pub users_after: Option<usize>,
}

/// Identifies the messages of a branch for the files saved with it, and
/// lists the runs they hold.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BranchDigest {
    /// Hash of the session key, the anchor and every message.
    pub key: String,
    /// Run ids of the branch, in order, without repeats.
    pub run_ids: Vec<String>,
    pub len: usize,
}

struct DigestBuilder {
    hasher: Sha256,
    run_ids: Vec<String>,
    len: usize,
}

impl DigestBuilder {
    fn new(session_key: &str, anchor: usize) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(session_key.as_bytes());
        hasher.update([0]);
        hasher.update(anchor.to_le_bytes());
        Self {
            hasher,
            run_ids: Vec::new(),
            len: 0,
        }
    }

    fn push(&mut self, message: &Value) {
        self.hasher.update(message.to_string().as_bytes());
        self.hasher.update([0]);
        self.len += 1;
        let Some(id) = message
            .get("run_id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
        else {
            return;
        };
        if !self.run_ids.iter().any(|known| known == id) {
            self.run_ids.push(id.to_string());
        }
    }

    fn push_raw(&mut self, raw: &str) -> Result<()> {
        self.push(&serde_json::from_str::<Value>(raw)?);
        Ok(())
    }

    fn finish(self) -> BranchDigest {
        BranchDigest {
            key: hex::encode(self.hasher.finalize()),
            run_ids: self.run_ids,
            len: self.len,
        }
    }
}

/// The digest of `messages` from `anchor` on, as [`SessionVersionStore`]
/// computes it from the transcript.
#[must_use]
pub fn branch_digest(session_key: &str, anchor: usize, messages: &[Value]) -> BranchDigest {
    let mut builder = DigestBuilder::new(session_key, anchor);
    for message in messages {
        builder.push(message);
    }
    builder.finish()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TruncateOutcome {
    /// Messages left in the history.
    pub kept: usize,
    pub removed: usize,
    /// The messages cut off, when a digest was asked for and some were.
    pub branch: Option<BranchDigest>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SwitchOutcome {
    /// Messages in the history after the switch.
    pub count: usize,
    /// The branch that left the history, when a digest was asked for.
    pub left: Option<BranchDigest>,
    /// The branch that entered it, when a digest was asked for.
    pub entered: Option<BranchDigest>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or_default()
}

fn hash_entry(entry: &Value) -> String {
    hex::encode(Sha256::digest(entry.to_string().as_bytes()))
}

fn changed() -> Error {
    Error::message("session history changed while it was read")
}

type Index = OwnedMutexGuard<TranscriptIndex>;

/// Run `work` on the refreshed index on a blocking thread and give the index back.
async fn on_index<T: Send + 'static>(
    mut index: Index,
    path: PathBuf,
    work: impl FnOnce(&TranscriptIndex, &Path) -> Result<T> + Send + 'static,
) -> Result<(Index, T)> {
    tokio::task::spawn_blocking(move || {
        index.refresh(&path)?;
        let value = work(&index, &path)?;
        Ok((index, value))
    })
    .await?
}

/// The prefix hash each anchor must carry to still apply: the hash of the
/// message before it, or `None` past the end of the history.
fn prefix_hashes(
    index: &TranscriptIndex,
    path: &Path,
    anchors: &[usize],
) -> Result<HashMap<usize, Option<String>>> {
    anchors
        .iter()
        .map(|&anchor| {
            let hash = match anchor {
                0 => Some(String::new()),
                anchor if anchor > index.len() => None,
                anchor => Some(hash_entry(&index.entry(path, anchor - 1)?)),
            };
            Ok((anchor, hash))
        })
        .collect()
}

fn is_current(meta: &RowMeta, hashes: &HashMap<usize, Option<String>>) -> bool {
    hashes
        .get(&meta.anchor)
        .and_then(Option::as_ref)
        .is_some_and(|hash| *hash == meta.prefix_hash)
}

/// Entries `from..` of the transcript as the JSON text of an array, with
/// their digest when `digest` names the session.
fn read_branch(
    index: &TranscriptIndex,
    path: &Path,
    from: usize,
    digest: Option<&str>,
) -> Result<(String, Option<BranchDigest>)> {
    use std::io::{Read, Seek, SeekFrom};
    let mut builder = digest.map(|key| DigestBuilder::new(key, from));
    let spans = index.spans(from..index.len());
    let bytes: u64 = spans.iter().map(|(_, len)| *len).sum();
    let mut json = String::with_capacity(usize::try_from(bytes).unwrap_or(0) + 2);
    json.push('[');
    let mut file = std::io::BufReader::new(std::fs::File::open(path)?);
    let mut line = Vec::new();
    for (position, (offset, len)) in spans.iter().enumerate() {
        file.seek(SeekFrom::Start(*offset))?;
        line.resize(usize::try_from(*len).map_err(|_| changed())?, 0);
        file.read_exact(&mut line)?;
        let text = std::str::from_utf8(&line).map_err(|_| changed())?.trim();
        if position > 0 {
            json.push(',');
        }
        json.push_str(text);
        if let Some(builder) = builder.as_mut() {
            builder.push_raw(text)?;
        }
    }
    json.push(']');
    Ok((json, builder.map(DigestBuilder::finish)))
}

fn branch_json(messages: String, nested: &[StoredRow]) -> Result<String> {
    let mut json = String::with_capacity(messages.len() + 16);
    json.push_str("{\"messages\":");
    json.push_str(&messages);
    drop(messages);
    if !nested.is_empty() {
        json.push_str(",\"nested\":");
        json.push_str(&serde_json::to_string(nested)?);
    }
    json.push('}');
    Ok(json)
}

fn check_anchor(
    index: &TranscriptIndex,
    path: &Path,
    keep: usize,
    check: &TruncateCheck,
) -> Result<()> {
    let refuse = || {
        Error::message(format!(
            "message {keep} is no longer the one that was chosen: the conversation changed, reload it and try again"
        ))
    };
    if check.created_at.is_some() || check.role.is_some() {
        let entry = index.entry(path, keep)?;
        if let Some(created_at) = check.created_at
            && entry.get("created_at").and_then(Value::as_i64) != Some(created_at)
        {
            return Err(refuse());
        }
        if let Some(role) = check.role.as_deref()
            && entry.get("role").and_then(Value::as_str) != Some(role)
        {
            return Err(refuse());
        }
    }
    if let Some(users_after) = check.users_after
        && index.users_after(keep) != users_after
    {
        return Err(refuse());
    }
    Ok(())
}

/// What a truncation found in the transcript.
struct Cut {
    len: usize,
    hashes: HashMap<usize, Option<String>>,
    keep_bytes: u64,
    end_bytes: u64,
    messages: String,
    digest: Option<BranchDigest>,
}

/// Stored branches are compact JSON; one written by hand may not be.
fn single_line(text: &str) -> Cow<'_, str> {
    if !text.contains('\n') {
        return Cow::Borrowed(text);
    }
    serde_json::from_str::<Value>(text)
        .map(|value| Cow::Owned(value.to_string()))
        .unwrap_or_else(|_| Cow::Owned(text.replace('\n', " ")))
}

/// Write the history as `keep_bytes` of the current transcript, then
/// `messages`, then whatever was appended past `end_bytes` since it was
/// read. Returns how many entries follow the prefix.
fn rewrite_after(
    path: &Path,
    keep_bytes: u64,
    end_bytes: u64,
    messages: &[&RawValue],
    mut digest: Option<&mut DigestBuilder>,
) -> Result<usize> {
    let mut written = messages.len();
    crate::transcript_file::rewrite(path, keep_bytes, |current, out| {
        for message in messages {
            let text = message.get();
            if let Some(builder) = digest.as_deref_mut() {
                builder.push_raw(text)?;
            }
            out.write_all(single_line(text).as_bytes())?;
            out.write_all(b"\n")?;
        }
        let end = current.metadata()?.len();
        let mut appended = Vec::new();
        crate::transcript_file::copy_range(current, end_bytes, end, &mut appended)?;
        written += appended
            .split(|byte| *byte == b'\n')
            .filter(|line| line.iter().any(|byte| !byte.is_ascii_whitespace()))
            .count();
        out.write_all(&appended)?;
        Ok(())
    })?;
    Ok(written)
}

/// SQLite-backed message versions, in the shared `antre.db`.
#[derive(Clone)]
pub struct SessionVersionStore {
    pool: sqlx::SqlitePool,
}

impl SessionVersionStore {
    pub fn new(pool: sqlx::SqlitePool) -> Self {
        Self { pool }
    }

    /// The version groups of the session's active history.
    pub async fn list(&self, history_store: &SessionStore, key: &str) -> Result<Vec<VersionGroup>> {
        history_store.ensure_migrated(key).await?;
        let path = history_store.path_for(key);
        let metas = rows::metas(&self.pool, key).await?;
        let anchors = rows::anchors(&metas);
        let index = full_read_turn(&path).await;
        let (_index, (hashes, ranks)) = on_index(index, path, move |index, path| {
            let hashes = prefix_hashes(index, path, &anchors)?;
            let ranks: HashMap<usize, Option<usize>> = anchors
                .iter()
                .map(|&anchor| {
                    let rank = index.is_user(anchor).then(|| index.users_after(anchor));
                    (anchor, rank)
                })
                .collect();
            Ok((hashes, ranks))
        })
        .await?;
        let current: Vec<RowMeta> = metas
            .into_iter()
            .filter(|meta| is_current(meta, &hashes))
            .collect();
        Ok(groups(&current, &ranks))
    }

    /// Keep the first `keep` messages; the rest becomes an earlier version.
    /// `keep` equal to the message count changes nothing, so a repeated
    /// request is harmless. With `digest`, the outcome identifies the
    /// messages cut off. The caller makes sure no run is writing to the
    /// session.
    pub async fn truncate(
        &self,
        history_store: &SessionStore,
        key: &str,
        keep: usize,
        check: &TruncateCheck,
        digest: bool,
    ) -> Result<TruncateOutcome> {
        history_store.ensure_migrated(key).await?;
        let path = history_store.path_for(key);
        let index = full_read_turn(&path).await;
        let metas = rows::metas(&self.pool, key).await?;
        let mut anchors = rows::anchors(&metas);
        anchors.push(keep);
        let check = check.clone();
        let session_key = digest.then(|| key.to_string());
        let (index, cut) = on_index(index, path.clone(), move |index, path| {
            let len = index.len();
            if keep > len {
                return Err(Error::message(format!(
                    "keep {keep} exceeds message count {len}"
                )));
            }
            if keep == len {
                return Ok(None);
            }
            check_anchor(index, path, keep, &check)?;
            let hashes = prefix_hashes(index, path, &anchors)?;
            let (messages, digest) = read_branch(index, path, keep, session_key.as_deref())?;
            Ok(Some(Cut {
                len,
                hashes,
                keep_bytes: index.byte_start(keep),
                end_bytes: index.byte_start(len),
                messages,
                digest,
            }))
        })
        .await?;
        let Some(cut) = cut else {
            return Ok(TruncateOutcome {
                kept: keep,
                removed: 0,
                branch: None,
            });
        };

        let prefix_hash = cut.hashes.get(&keep).cloned().flatten().unwrap_or_default();
        let stale: Vec<&RowMeta> = metas
            .iter()
            .filter(|meta| !is_current(meta, &cut.hashes))
            .collect();
        let here: Vec<&RowMeta> = metas
            .iter()
            .filter(|meta| meta.anchor == keep && is_current(meta, &cut.hashes))
            .collect();
        let mut last = here.iter().map(|meta| meta.position).max().unwrap_or(0);
        let now = now_ms();
        let mut tx = self.pool.begin().await?;
        rows::delete_each(&mut tx, key, &stale).await?;
        let nested = rows::take_below(&mut tx, key, keep).await?;
        let branch = branch_json(cut.messages, &nested)?;
        drop(nested);
        match here.iter().find(|meta| meta.active) {
            Some(active) => {
                rows::set_branch(&mut tx, key, keep, active.position, Some(&branch)).await?;
            },
            None => {
                last += 1;
                rows::insert(&mut tx, key, keep, last, &prefix_hash, Some(&branch), now).await?;
            },
        }
        drop(branch);
        rows::insert(&mut tx, key, keep, last + 1, &prefix_hash, None, now).await?;
        // Committed before the history file is cut: if cutting fails, the
        // version holds a copy of what is still in the file.
        tx.commit().await?;

        let (keep_bytes, end_bytes) = (cut.keep_bytes, cut.end_bytes);
        let (_index, appended) = on_index(index, path, move |_, path| {
            rewrite_after(path, keep_bytes, end_bytes, &[], None)
        })
        .await?;
        Ok(TruncateOutcome {
            kept: keep + appended,
            removed: cut.len - keep,
            branch: cut.digest,
        })
    }

    /// Make version `position` at `anchor` the session's history. With
    /// `digest`, the outcome identifies the branches that left and entered
    /// it. The caller makes sure no run is writing to the session.
    pub async fn switch(
        &self,
        history_store: &SessionStore,
        key: &str,
        anchor: usize,
        position: u32,
        digest: bool,
    ) -> Result<SwitchOutcome> {
        history_store.ensure_migrated(key).await?;
        let path = history_store.path_for(key);
        let index = full_read_turn(&path).await;
        let metas = rows::metas(&self.pool, key).await?;
        let anchors = rows::anchors(&metas);
        let (index, (hashes, len)) = on_index(index, path.clone(), move |index, path| {
            Ok((prefix_hashes(index, path, &anchors)?, index.len()))
        })
        .await?;
        let missing = || Error::message(format!("no version {position} at message {anchor}"));
        let target = metas
            .iter()
            .find(|meta| meta.anchor == anchor && meta.position == position)
            .filter(|meta| is_current(meta, &hashes))
            .ok_or_else(missing)?;
        if target.active {
            return Ok(SwitchOutcome {
                count: len,
                left: None,
                entered: None,
            });
        }

        let session_key = digest.then(|| key.to_string());
        let (index, (tail, left, keep_bytes, end_bytes)) =
            on_index(index, path.clone(), move |index, path| {
                let (tail, left) = read_branch(index, path, anchor, session_key.as_deref())?;
                Ok((
                    tail,
                    left,
                    index.byte_start(anchor),
                    index.byte_start(index.len()),
                ))
            })
            .await?;

        // The leaving branch is stored first, and the entering one stays
        // stored until the history file holds it.
        let stale: Vec<&RowMeta> = metas
            .iter()
            .filter(|meta| !is_current(meta, &hashes))
            .collect();
        let active = metas.iter().find(|meta| {
            meta.anchor == anchor
                && meta.active
                && meta.position != position
                && is_current(meta, &hashes)
        });
        let mut tx = self.pool.begin().await?;
        rows::delete_each(&mut tx, key, &stale).await?;
        let nested = rows::take_below(&mut tx, key, anchor).await?;
        if let Some(active) = active {
            if anchor >= len && nested.is_empty() {
                rows::delete_each(&mut tx, key, &[active]).await?;
            } else {
                let branch = branch_json(tail, &nested)?;
                rows::set_branch(&mut tx, key, anchor, active.position, Some(&branch)).await?;
            }
        }
        tx.commit().await?;

        let text = rows::branch_text(&self.pool, key, anchor, position)
            .await?
            .ok_or_else(missing)?;
        let session_key = digest.then(|| key.to_string());
        let (_index, (written, entered, entered_nested)) = on_index(index, path, move |_, path| {
            let entering: rows::BranchView<'_> = serde_json::from_str(&text)?;
            let mut builder = session_key.map(|key| DigestBuilder::new(&key, anchor));
            let written = rewrite_after(
                path,
                keep_bytes,
                end_bytes,
                &entering.messages,
                builder.as_mut(),
            )?;
            Ok((written, builder.map(DigestBuilder::finish), entering.nested))
        })
        .await?;

        let mut tx = self.pool.begin().await?;
        rows::set_branch(&mut tx, key, anchor, position, None).await?;
        for row in &entered_nested {
            rows::insert_stored(&mut tx, key, row).await?;
        }
        rows::delete_singletons(&mut tx, key).await?;
        tx.commit().await?;
        Ok(SwitchOutcome {
            count: anchor.min(len) + written,
            left,
            entered,
        })
    }

    /// Forget every version of the session.
    pub async fn clear(&self, key: &str) -> Result<()> {
        sqlx::query("DELETE FROM session_versions WHERE session_key = ?")
            .bind(key)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

fn groups(rows: &[RowMeta], ranks: &HashMap<usize, Option<usize>>) -> Vec<VersionGroup> {
    let mut anchors: Vec<usize> = rows.iter().map(|row| row.anchor).collect();
    anchors.sort_unstable();
    anchors.dedup();
    anchors
        .into_iter()
        .filter_map(|anchor| {
            let mut versions: Vec<&RowMeta> =
                rows.iter().filter(|row| row.anchor == anchor).collect();
            versions.sort_by_key(|row| row.position);
            let active = versions.iter().find(|row| row.active)?.position;
            Some(VersionGroup {
                anchor,
                positions: versions.iter().map(|row| row.position).collect(),
                active,
                user_rank_from_end: ranks.get(&anchor).copied().flatten(),
            })
        })
        .filter(|group| group.positions.len() > 1)
        .collect()
}

#[cfg(test)]
#[path = "versions_tests.rs"]
mod tests;
