//! The files that go with each message version, so rewinding a conversation
//! or switching versions can put the code back too.
//!
//! Before a branch is cut off (edit, regenerate) or swapped out (version
//! switch), every file the session's agent has touched is snapshotted and the
//! snapshot is filed under a hash of that branch's messages. A branch that
//! comes back into the history carries the same messages, so its snapshot is
//! found again. Snapshots are ordinary checkpoints and share their pruning.
//! See `docs/src/web-chat.md`.

use std::path::{Path, PathBuf};

use {
    antre_sessions::versions::BranchDigest,
    antre_tools::checkpoints::{CheckpointManager, TurnRecord, TurnRestoreOutcome},
    serde::{Deserialize, Serialize},
    serde_json::Value,
};

/// What a rewind or a version switch does to the files the agent changed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FileMode {
    /// Leave the files as they are.
    #[default]
    Keep,
    /// Undo the agent's changes made after the rewind point and, on a switch,
    /// bring back the files of the version switched to.
    Restore,
}

impl FileMode {
    pub(crate) fn from_params(params: &Value) -> Result<Self, String> {
        match params.get("files") {
            None | Some(Value::Null) => Ok(Self::Keep),
            Some(value) => serde_json::from_value(value.clone())
                .map_err(|_| "'files' must be \"keep\" or \"restore\"".to_string()),
        }
    }
}

/// What restoring the files did, for the caller to report.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FilesOutcome {
    /// Files undone or put back.
    pub restored: usize,
    pub paths: Vec<String>,
    pub errors: Vec<String>,
    /// A version switched to had no saved files (it predates this feature,
    /// or its snapshot was pruned): only the agent's later changes were undone.
    pub missing_snapshot: bool,
}

impl FilesOutcome {
    fn absorb(&mut self, outcome: TurnRestoreOutcome) {
        self.restored += outcome.restored;
        for path in outcome.paths {
            if !self.paths.contains(&path) {
                self.paths.push(path);
            }
        }
        self.errors.extend(outcome.errors);
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct Snapshot {
    session_key: String,
    created_at: i64,
    checkpoint_ids: Vec<String>,
}

pub(crate) struct CodeStates {
    checkpoints: CheckpointManager,
    dir: PathBuf,
}

fn now_ms() -> i64 {
    let now = time::OffsetDateTime::now_utc();
    i64::try_from(now.unix_timestamp_nanos() / 1_000_000).unwrap_or(i64::MAX)
}

impl CodeStates {
    /// Keep snapshots next to the agent's own checkpoints in `data_dir`.
    #[must_use]
    pub(crate) fn new(data_dir: &Path) -> Self {
        Self::with_checkpoints(
            CheckpointManager::new(data_dir.to_path_buf()),
            data_dir.join("checkpoints").join("code-states"),
        )
    }

    #[must_use]
    pub(crate) fn with_checkpoints(checkpoints: CheckpointManager, dir: PathBuf) -> Self {
        Self { checkpoints, dir }
    }

    fn turns(&self, session_key: &str) -> Vec<TurnRecord> {
        self.checkpoints
            .read_turns(usize::MAX, Some(session_key))
            .unwrap_or_else(|error| {
                tracing::warn!(%error, session_key, "could not read the checkpoint turns");
                Vec::new()
            })
    }

    /// Every path the session's agent has changed.
    fn touched_paths(&self, session_key: &str) -> Vec<String> {
        let mut paths: Vec<String> = Vec::new();
        for path in self
            .turns(session_key)
            .into_iter()
            .flat_map(|turn| turn.source_paths)
        {
            if !paths.contains(&path) {
                paths.push(path);
            }
        }
        paths
    }

    /// Runs of the session that changed at least one file.
    pub(crate) fn runs_with_file_changes(
        &self,
        session_key: &str,
    ) -> std::collections::HashSet<String> {
        self.turns(session_key)
            .into_iter()
            .filter(|turn| !turn.source_paths.is_empty())
            .map(|turn| turn.run_id)
            .collect()
    }

    /// Whether the session's agent has changed any file, so a version switch
    /// has files to swap.
    pub(crate) fn has_file_changes(&self, session_key: &str) -> bool {
        !self.touched_paths(session_key).is_empty()
    }

    /// Snapshot the session's files as the files of `branch`. Nothing is
    /// saved when the agent never changed a file.
    pub(crate) async fn save(&self, session_key: &str, branch: &BranchDigest) {
        let paths = self.touched_paths(session_key);
        if paths.is_empty() || branch.len == 0 {
            return;
        }
        let mut checkpoint_ids = Vec::with_capacity(paths.len());
        for path in &paths {
            match self
                .checkpoints
                .checkpoint_path(Path::new(path), "message version files")
                .await
            {
                Ok(record) => checkpoint_ids.push(record.id),
                Err(error) => tracing::warn!(%error, path, "could not snapshot a file"),
            }
        }
        let snapshot = Snapshot {
            session_key: session_key.to_string(),
            created_at: now_ms(),
            checkpoint_ids,
        };
        let file = self.snapshot_file(branch);
        let written = async {
            tokio::fs::create_dir_all(&self.dir).await?;
            let body = serde_json::to_vec(&snapshot).map_err(std::io::Error::other)?;
            tokio::fs::write(&file, body).await
        }
        .await;
        if let Err(error) = written {
            tracing::warn!(%error, session_key, "could not save the version's files");
        }
    }

    /// Undo the file changes of the runs `ids`.
    pub(crate) async fn undo(&self, session_key: &str, ids: &[String]) -> FilesOutcome {
        let mut outcome = FilesOutcome::default();
        if ids.is_empty() {
            return outcome;
        }
        let turns: Vec<TurnRecord> = self
            .turns(session_key)
            .into_iter()
            .filter(|turn| ids.contains(&turn.run_id))
            .collect();
        outcome.absorb(self.checkpoints.restore_turns(&turns).await);
        outcome
    }

    fn snapshot_file(&self, branch: &BranchDigest) -> PathBuf {
        self.dir.join(format!("{}.json", branch.key))
    }

    /// Swap the files of the branch `left` for those saved for `entered`.
    /// Without a saved snapshot for `entered` the files are left alone, since
    /// undoing `left` alone would not give `entered`'s files either.
    pub(crate) async fn switch_files(
        &self,
        session_key: &str,
        left: &BranchDigest,
        entered: &BranchDigest,
    ) -> FilesOutcome {
        let saved = tokio::fs::try_exists(self.snapshot_file(entered))
            .await
            .unwrap_or(false);
        if !saved {
            return FilesOutcome {
                missing_snapshot: true,
                ..FilesOutcome::default()
            };
        }
        let mut outcome = self.undo(session_key, &left.run_ids).await;
        if !self.bring_back(entered, &mut outcome).await {
            outcome.missing_snapshot = true;
        }
        outcome
    }

    /// Put back the files saved for `branch`. `false` when none were saved.
    pub(crate) async fn bring_back(
        &self,
        branch: &BranchDigest,
        outcome: &mut FilesOutcome,
    ) -> bool {
        let file = self.snapshot_file(branch);
        let Ok(body) = tokio::fs::read(&file).await else {
            return false;
        };
        let Ok(snapshot) = serde_json::from_slice::<Snapshot>(&body) else {
            return false;
        };
        for id in &snapshot.checkpoint_ids {
            match self.checkpoints.restore(id).await {
                Ok(record) => {
                    outcome.restored += 1;
                    if !outcome.paths.contains(&record.source_path) {
                        outcome.paths.push(record.source_path);
                    }
                },
                Err(error) => outcome.errors.push(format!("{id}: {error}")),
            }
        }
        true
    }

    /// Forget the saved files of a session (reset, clear, delete).
    pub(crate) async fn forget(&self, session_key: &str) {
        let Ok(mut entries) = tokio::fs::read_dir(&self.dir).await else {
            return;
        };
        while let Ok(Some(entry)) = entries.next_entry().await {
            let Ok(body) = tokio::fs::read(entry.path()).await else {
                continue;
            };
            let belongs = serde_json::from_slice::<Snapshot>(&body)
                .is_ok_and(|snapshot| snapshot.session_key == session_key);
            if belongs && let Err(error) = tokio::fs::remove_file(entry.path()).await {
                tracing::warn!(%error, session_key, "could not forget a version's files");
            }
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, antre_sessions::versions::branch_digest, serde_json::json};

    fn digest(session_key: &str, anchor: usize, messages: &[Value]) -> BranchDigest {
        branch_digest(session_key, anchor, messages)
    }

    fn runs(messages: &[Value]) -> Vec<String> {
        digest("s", 0, messages).run_ids
    }

    struct Fixture {
        states: CodeStates,
        manager: CheckpointManager,
        work: tempfile::TempDir,
        _data: tempfile::TempDir,
    }

    fn fixture() -> Fixture {
        let data = tempfile::tempdir().unwrap();
        let manager = CheckpointManager::new(data.path().to_path_buf());
        Fixture {
            states: CodeStates::with_checkpoints(
                manager.clone(),
                data.path().join("checkpoints/code-states"),
            ),
            manager,
            work: tempfile::tempdir().unwrap(),
            _data: data,
        }
    }

    impl Fixture {
        /// What the auto-checkpoint hook does: snapshot, then the agent writes.
        async fn agent_writes(&self, run_id: &str, name: &str, content: &str) -> String {
            let path = self.work.path().join(name);
            let record = self
                .manager
                .checkpoint_path(&path, "before write")
                .await
                .unwrap();
            std::fs::write(&path, content).unwrap();
            let source = path.display().to_string();
            self.manager
                .append_turn(&TurnRecord {
                    run_id: run_id.into(),
                    session_key: "s".into(),
                    created_at: now_ms(),
                    checkpoint_ids: vec![record.id],
                    source_paths: vec![source.clone()],
                })
                .unwrap();
            source
        }

        fn read(&self, name: &str) -> Option<String> {
            std::fs::read_to_string(self.work.path().join(name)).ok()
        }
    }

    fn reply(run_id: &str, text: &str) -> Vec<Value> {
        vec![
            json!({"role": "user", "content": text, "run_id": run_id}),
            json!({"role": "assistant", "content": "done", "run_id": run_id}),
        ]
    }

    #[test]
    fn file_mode_defaults_to_keep_and_rejects_unknown_values() {
        assert_eq!(FileMode::from_params(&json!({})).unwrap(), FileMode::Keep);
        assert_eq!(
            FileMode::from_params(&json!({"files": "restore"})).unwrap(),
            FileMode::Restore
        );
        assert!(FileMode::from_params(&json!({"files": "both"})).is_err());
    }

    /// Snapshots saved before branches were read through the transcript
    /// index are filed under this hash; they must still be found.
    #[test]
    fn the_snapshot_key_is_the_one_earlier_versions_used() {
        use sha2::{Digest, Sha256};
        let messages = reply("r1", "a");
        let mut hasher = Sha256::new();
        hasher.update(b"s");
        hasher.update([0]);
        hasher.update(3usize.to_le_bytes());
        for message in &messages {
            hasher.update(message.to_string().as_bytes());
            hasher.update([0]);
        }
        assert_eq!(
            digest("s", 3, &messages).key,
            hex::encode(hasher.finalize())
        );
    }

    #[test]
    fn run_ids_are_ordered_and_unique() {
        let mut messages = reply("r1", "a");
        messages.extend(reply("r2", "b"));
        messages.push(json!({"role": "assistant", "content": "x"}));
        assert_eq!(runs(&messages), vec!["r1", "r2"]);
    }

    #[tokio::test]
    async fn undo_puts_files_back_as_they_were_before_the_branch() {
        let fx = fixture();
        std::fs::write(fx.work.path().join("a.txt"), "original").unwrap();
        fx.agent_writes("r1", "a.txt", "v1").await;
        fx.agent_writes("r1", "new.txt", "created").await;

        let outcome = fx.states.undo("s", &runs(&reply("r1", "edit a"))).await;
        assert_eq!(outcome.restored, 2);
        assert!(outcome.errors.is_empty());
        assert_eq!(fx.read("a.txt").as_deref(), Some("original"));
        assert_eq!(
            fx.read("new.txt"),
            None,
            "a file the run created is removed"
        );
    }

    #[tokio::test]
    async fn a_saved_branch_gets_its_files_back() {
        let fx = fixture();
        std::fs::write(fx.work.path().join("a.txt"), "original").unwrap();
        let first = reply("r1", "make it v1");
        fx.agent_writes("r1", "a.txt", "v1").await;

        // Edit with files restored: save v1's files, then undo them.
        fx.states.save("s", &digest("s", 0, &first)).await;
        fx.states.undo("s", &runs(&first)).await;
        assert_eq!(fx.read("a.txt").as_deref(), Some("original"));

        // The second version writes something else.
        let second = reply("r2", "make it v2");
        fx.agent_writes("r2", "a.txt", "v2").await;

        // Switch back to the first version.
        fx.states.save("s", &digest("s", 0, &second)).await;
        let mut outcome = fx.states.undo("s", &runs(&second)).await;
        assert!(
            fx.states
                .bring_back(&digest("s", 0, &first), &mut outcome)
                .await
        );
        assert_eq!(fx.read("a.txt").as_deref(), Some("v1"));

        // And forward again.
        let mut outcome = fx.states.undo("s", &runs(&first)).await;
        assert!(
            fx.states
                .bring_back(&digest("s", 0, &second), &mut outcome)
                .await
        );
        assert_eq!(fx.read("a.txt").as_deref(), Some("v2"));
    }

    #[tokio::test]
    async fn switching_to_a_version_without_saved_files_leaves_them() {
        let fx = fixture();
        std::fs::write(fx.work.path().join("a.txt"), "original").unwrap();
        let old = reply("r0", "from before this feature");
        let current = reply("r1", "make it v1");
        fx.agent_writes("r1", "a.txt", "v1").await;
        let outcome = fx
            .states
            .switch_files("s", &digest("s", 0, &current), &digest("s", 0, &old))
            .await;
        assert!(outcome.missing_snapshot);
        assert_eq!(outcome.restored, 0);
        assert_eq!(fx.read("a.txt").as_deref(), Some("v1"));

        fx.states.save("s", &digest("s", 0, &old)).await;
        let outcome = fx
            .states
            .switch_files("s", &digest("s", 0, &current), &digest("s", 0, &old))
            .await;
        assert!(!outcome.missing_snapshot);
        assert!(outcome.restored > 0);
    }

    #[tokio::test]
    async fn only_sessions_whose_agent_wrote_a_file_have_file_changes() {
        let fx = fixture();
        assert!(!fx.states.has_file_changes("s"));
        fx.agent_writes("r1", "a.txt", "v1").await;
        assert!(fx.states.has_file_changes("s"));
        assert!(!fx.states.has_file_changes("other"));
        let runs = fx.states.runs_with_file_changes("s");
        assert!(runs.contains("r1"));
        assert_eq!(runs.len(), 1);
    }

    #[tokio::test]
    async fn unknown_branches_and_untouched_sessions_have_no_snapshot() {
        let fx = fixture();
        let branch = reply("r1", "hi");
        fx.states.save("s", &digest("s", 0, &branch)).await;
        let mut outcome = FilesOutcome::default();
        assert!(
            !fx.states
                .bring_back(&digest("s", 0, &branch), &mut outcome)
                .await
        );

        fx.agent_writes("r1", "a.txt", "v1").await;
        fx.states.save("s", &digest("s", 0, &branch)).await;
        assert!(
            !fx.states
                .bring_back(&digest("s", 2, &branch), &mut outcome)
                .await
        );
        assert!(
            !fx.states
                .bring_back(&digest("other", 0, &branch), &mut outcome)
                .await
        );
        assert!(
            fx.states
                .bring_back(&digest("s", 0, &branch), &mut outcome)
                .await
        );
    }

    #[tokio::test]
    async fn forget_drops_only_that_session() {
        let fx = fixture();
        fx.agent_writes("r1", "a.txt", "v1").await;
        let branch = reply("r1", "hi");
        fx.states.save("s", &digest("s", 0, &branch)).await;
        fx.states.forget("other").await;
        let mut outcome = FilesOutcome::default();
        assert!(
            fx.states
                .bring_back(&digest("s", 0, &branch), &mut outcome)
                .await
        );
        fx.states.forget("s").await;
        assert!(
            !fx.states
                .bring_back(&digest("s", 0, &branch), &mut outcome)
                .await
        );
    }
}
