//! Stops the automatic compaction of a session it does not help. Kept in
//! memory: a restart starts every session afresh.

use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard},
};

use antre_sessions::compaction::CompactionPause;

/// A context that fills up within this many model calls of its compaction
/// gained nothing from it. Calls rather than messages of the user, because one
/// message can start hundreds of calls.
const RAPID_CALLS: u32 = 3;
/// Rapid refills, or failures, in a row before a session is paused.
const MAX_IN_A_ROW: u32 = 3;
/// Turns a paused session completes before compaction is tried again.
const TURNS_TO_RESUME: u32 = 3;

#[derive(Debug, Default)]
struct Health {
    /// Model calls since the last compaction; `None` before the first one.
    calls: Option<u32>,
    refills: u32,
    failures: u32,
    paused: Option<Pause>,
    /// A hook refused the last automatic compaction.
    refused: bool,
}

#[derive(Debug)]
struct Pause {
    reason: CompactionPause,
    turns: u32,
}

/// Whether an automatic compaction may run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Permission {
    Granted,
    /// This request is what paused the session.
    JustPaused(CompactionPause),
    Paused,
}

#[derive(Debug, Default)]
pub(crate) struct CompactionHealth {
    sessions: Mutex<HashMap<String, Health>>,
}

impl CompactionHealth {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Health>> {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The context reached its limit: ask to compact it.
    pub(crate) fn request(&self, session_key: &str) -> Permission {
        let mut sessions = self.lock();
        let health = sessions.entry(session_key.to_string()).or_default();
        if health.paused.is_some() {
            return Permission::Paused;
        }
        if health.calls.is_some_and(|calls| calls <= RAPID_CALLS) {
            health.refills += 1;
        } else {
            health.refills = 0;
        }
        if health.refills < MAX_IN_A_ROW {
            return Permission::Granted;
        }
        Permission::JustPaused(health.pause(CompactionPause::Refilling))
    }

    /// An automatic compaction made room.
    pub(crate) fn compacted(&self, session_key: &str) {
        let mut sessions = self.lock();
        let health = sessions.entry(session_key.to_string()).or_default();
        health.calls = Some(0);
        health.failures = 0;
        health.refused = false;
    }

    /// A hook refused an automatic compaction, which says nothing about its
    /// worth. Returns whether the one before went through.
    pub(crate) fn refused(&self, session_key: &str) -> bool {
        let mut sessions = self.lock();
        let health = sessions.entry(session_key.to_string()).or_default();
        health.calls = None;
        !std::mem::replace(&mut health.refused, true)
    }

    /// An automatic compaction failed. Returns the pause it caused.
    pub(crate) fn failed(&self, session_key: &str, no_room: bool) -> Option<CompactionPause> {
        let mut sessions = self.lock();
        let health = sessions.entry(session_key.to_string()).or_default();
        if no_room {
            return Some(health.pause(CompactionPause::NoRoom));
        }
        health.failures += 1;
        (health.failures >= MAX_IN_A_ROW).then(|| health.pause(CompactionPause::Failing))
    }

    /// A model call was made.
    pub(crate) fn call_made(&self, session_key: &str) {
        if let Some(calls) = self
            .lock()
            .get_mut(session_key)
            .and_then(|health| health.calls.as_mut())
        {
            *calls = calls.saturating_add(1);
        }
    }

    /// A turn got its answer.
    pub(crate) fn turn_completed(&self, session_key: &str) {
        let mut sessions = self.lock();
        let Some(pause) = sessions
            .get_mut(session_key)
            .and_then(|health| health.paused.as_mut())
        else {
            return;
        };
        pause.turns += 1;
        if pause.turns >= TURNS_TO_RESUME {
            sessions.remove(session_key);
        }
    }

    pub(crate) fn paused(&self, session_key: &str) -> Option<CompactionPause> {
        self.lock()
            .get(session_key)
            .and_then(|health| health.paused.as_ref())
            .map(|pause| pause.reason)
    }

    /// No compaction is likely soon, so none is worth preparing.
    pub(crate) fn holds_back(&self, session_key: &str) -> bool {
        self.lock()
            .get(session_key)
            .is_some_and(|health| health.refused || health.paused.is_some())
    }

    /// Start afresh: the user compacted or cleared the session.
    pub(crate) fn reset(&self, session_key: &str) {
        self.lock().remove(session_key);
    }
}

impl Health {
    fn pause(&mut self, reason: CompactionPause) -> CompactionPause {
        self.paused = Some(Pause { reason, turns: 0 });
        reason
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "main";

    fn calls(health: &CompactionHealth, count: u32) {
        for _ in 0..count {
            health.call_made(KEY);
        }
    }

    /// Compacts, then fills the context again after `count` calls.
    fn refill(health: &CompactionHealth, count: u32) -> Permission {
        health.compacted(KEY);
        calls(health, count);
        health.request(KEY)
    }

    #[test]
    fn three_rapid_refills_in_a_row_pause_the_session() {
        let health = CompactionHealth::default();
        assert_eq!(health.request(KEY), Permission::Granted);
        assert_eq!(refill(&health, 3), Permission::Granted);
        assert_eq!(refill(&health, 1), Permission::Granted);
        assert_eq!(
            refill(&health, 0),
            Permission::JustPaused(CompactionPause::Refilling)
        );
        assert_eq!(health.request(KEY), Permission::Paused);
        assert_eq!(health.paused(KEY), Some(CompactionPause::Refilling));
        assert_eq!(health.paused("other"), None);
    }

    #[test]
    fn a_longer_stretch_of_work_starts_the_count_again() {
        let health = CompactionHealth::default();
        for count in [1, 1, 4, 1, 1, 50, 2, 2] {
            assert_eq!(refill(&health, count), Permission::Granted, "{count}");
        }
    }

    #[test]
    fn a_reset_or_three_turns_re_arm() {
        let health = CompactionHealth::default();
        assert!(health.failed(KEY, true).is_some());
        health.reset(KEY);
        assert_eq!(health.request(KEY), Permission::Granted);

        assert!(health.failed(KEY, true).is_some());
        health.turn_completed(KEY);
        health.turn_completed(KEY);
        assert_eq!(health.request(KEY), Permission::Paused);
        health.turn_completed(KEY);
        assert_eq!(health.request(KEY), Permission::Granted);
    }

    #[test]
    fn failures_pause_after_three_and_a_success_forgets_them() {
        let health = CompactionHealth::default();
        assert_eq!(health.failed(KEY, false), None);
        assert_eq!(health.failed(KEY, false), None);
        health.compacted(KEY);
        assert_eq!(health.failed(KEY, false), None);
        assert_eq!(health.failed(KEY, false), None);
        assert_eq!(health.failed(KEY, false), Some(CompactionPause::Failing));
    }

    #[test]
    fn a_refusal_is_told_once_and_never_pauses() {
        let health = CompactionHealth::default();
        assert_eq!(refill(&health, 1), Permission::Granted);
        assert!(!health.holds_back(KEY));
        assert!(health.refused(KEY));
        for _ in 0..5 {
            assert_eq!(health.request(KEY), Permission::Granted);
            assert!(!health.refused(KEY));
        }
        assert!(health.holds_back(KEY));
        health.compacted(KEY);
        assert!(!health.holds_back(KEY));
        assert!(health.refused(KEY));
    }

    #[test]
    fn no_room_pauses_at_once() {
        let health = CompactionHealth::default();
        assert_eq!(health.failed(KEY, true), Some(CompactionPause::NoRoom));
        assert_eq!(health.request(KEY), Permission::Paused);
    }
}
