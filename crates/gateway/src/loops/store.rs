//! The loop of each session, kept in `data_dir()/loops.json` so loops come
//! back after a restart.

use std::{collections::HashMap, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionLoop {
    pub session_key: String,
    pub prompt: String,
    /// Seconds between runs; `None` when the agent picks each delay.
    pub interval_secs: Option<u64>,
    /// Unix milliseconds of the next run; `None` while a self-paced run
    /// waits for the agent to schedule the next one.
    pub next_at: Option<i64>,
    /// Runs started so far.
    pub iterations: u32,
    pub created_at: i64,
    /// The loop ends at this time even if nothing stops it.
    pub expires_at: i64,
    /// Why the agent picked the next delay, for self-paced loops.
    pub reason: Option<String>,
}

#[derive(Default)]
pub(crate) struct LoopStore {
    path: Option<PathBuf>,
    loops: Mutex<HashMap<String, SessionLoop>>,
}

impl LoopStore {
    /// Load the loops saved at `path`; a missing or unreadable file is empty.
    pub(crate) fn load(path: PathBuf) -> Self {
        let loops = std::fs::read(&path)
            .ok()
            .and_then(|body| serde_json::from_slice::<Vec<SessionLoop>>(&body).ok())
            .unwrap_or_default()
            .into_iter()
            .map(|entry| (entry.session_key.clone(), entry))
            .collect();
        Self {
            path: Some(path),
            loops: Mutex::new(loops),
        }
    }

    fn save(&self, loops: &HashMap<String, SessionLoop>) {
        let Some(path) = &self.path else {
            return;
        };
        let mut entries: Vec<&SessionLoop> = loops.values().collect();
        entries.sort_by(|a, b| a.session_key.cmp(&b.session_key));
        let written = serde_json::to_vec_pretty(&entries)
            .map_err(std::io::Error::other)
            .and_then(|body| {
                if let Some(parent) = path.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                let temp = path.with_extension("json.tmp");
                std::fs::write(&temp, body)?;
                std::fs::rename(&temp, path)
            });
        if let Err(error) = written {
            tracing::warn!(%error, path = %path.display(), "could not save the loops");
        }
    }

    pub(crate) fn get(&self, session_key: &str) -> Option<SessionLoop> {
        self.loops
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(session_key)
            .cloned()
    }

    pub(crate) fn all(&self) -> Vec<SessionLoop> {
        self.loops
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .cloned()
            .collect()
    }

    /// Replace the session's loop.
    pub(crate) fn put(&self, entry: SessionLoop) {
        let mut loops = self.loops.lock().unwrap_or_else(|e| e.into_inner());
        loops.insert(entry.session_key.clone(), entry);
        self.save(&loops);
    }

    /// Change the session's loop in place; `None` when it has none.
    pub(crate) fn update(
        &self,
        session_key: &str,
        change: impl FnOnce(&mut SessionLoop),
    ) -> Option<SessionLoop> {
        let mut loops = self.loops.lock().unwrap_or_else(|e| e.into_inner());
        let entry = loops.get_mut(session_key)?;
        change(entry);
        let updated = entry.clone();
        self.save(&loops);
        Some(updated)
    }

    pub(crate) fn remove(&self, session_key: &str) -> Option<SessionLoop> {
        let mut loops = self.loops.lock().unwrap_or_else(|e| e.into_inner());
        let removed = loops.remove(session_key);
        if removed.is_some() {
            self.save(&loops);
        }
        removed
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn entry(key: &str) -> SessionLoop {
        SessionLoop {
            session_key: key.into(),
            prompt: "check the build".into(),
            interval_secs: Some(600),
            next_at: Some(1_000),
            iterations: 0,
            created_at: 0,
            expires_at: 10_000,
            reason: None,
        }
    }

    #[test]
    fn loops_survive_a_reload() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("loops.json");
        let store = LoopStore::load(path.clone());
        assert!(store.all().is_empty());
        store.put(entry("a"));
        store.put(entry("b"));
        store.update("a", |entry| entry.iterations = 3).unwrap();
        assert!(store.update("missing", |_| {}).is_none());
        store.remove("b");

        let reloaded = LoopStore::load(path);
        assert_eq!(reloaded.all().len(), 1);
        assert_eq!(reloaded.get("a").unwrap().iterations, 3);
        assert!(reloaded.get("b").is_none());
    }

    #[test]
    fn a_damaged_file_starts_empty() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("loops.json");
        std::fs::write(&path, "not json").unwrap();
        assert!(LoopStore::load(path).all().is_empty());
    }
}
