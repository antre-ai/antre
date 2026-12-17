//! Per-session mailbox for guidance sent while a run is active.
//!
//! Notes wait here until the running agent loop picks them up between
//! iterations. The board also remembers which queued messages reached the
//! model, so the end of a run can put the others back in the queue.

use std::{collections::HashMap, sync::Mutex};

pub use antre_agents::runner::SteerNote;

#[derive(Debug, Default)]
struct SessionSteering {
    pending: Vec<SteerNote>,
    applied: Vec<u64>,
}

#[derive(Debug, Default)]
pub struct SteerBoard {
    sessions: Mutex<HashMap<String, SessionSteering>>,
}

impl SteerBoard {
    fn with_sessions<T>(&self, f: impl FnOnce(&mut HashMap<String, SessionSteering>) -> T) -> T {
        let mut sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        f(&mut sessions)
    }

    pub fn push(&self, session_key: &str, note: SteerNote) {
        self.with_sessions(|sessions| {
            sessions
                .entry(session_key.to_string())
                .or_default()
                .pending
                .push(note);
        });
    }

    /// Hand the waiting notes to the running loop.
    #[must_use]
    pub fn take_pending(&self, session_key: &str) -> Vec<SteerNote> {
        self.with_sessions(|sessions| {
            sessions
                .get_mut(session_key)
                .map(|session| std::mem::take(&mut session.pending))
                .unwrap_or_default()
        })
    }

    /// Take back the queued message `seq` before the loop picks it up.
    /// `false` once the loop has it.
    #[must_use]
    pub fn withdraw(&self, session_key: &str, seq: u64) -> bool {
        self.with_sessions(|sessions| {
            let Some(session) = sessions.get_mut(session_key) else {
                return false;
            };
            let before = session.pending.len();
            session.pending.retain(|note| note.seq != Some(seq));
            session.pending.len() != before
        })
    }

    /// Queued messages the running reply has already read.
    #[must_use]
    pub fn applied(&self, session_key: &str) -> Vec<u64> {
        self.with_sessions(|sessions| {
            sessions
                .get(session_key)
                .map(|session| session.applied.clone())
                .unwrap_or_default()
        })
    }

    /// The loop injected these notes into the conversation.
    pub fn mark_applied(&self, session_key: &str, notes: &[SteerNote]) {
        let seqs: Vec<u64> = notes.iter().filter_map(|note| note.seq).collect();
        if seqs.is_empty() {
            return;
        }
        self.with_sessions(|sessions| {
            sessions
                .entry(session_key.to_string())
                .or_default()
                .applied
                .extend(seqs);
        });
    }

    /// The run ended: drop notes it never picked up and return the queued
    /// messages that did reach the model.
    #[must_use]
    pub fn finish_run(&self, session_key: &str) -> Vec<u64> {
        self.with_sessions(|sessions| {
            sessions
                .remove(session_key)
                .map(|session| session.applied)
                .unwrap_or_default()
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn pending_notes_are_handed_over_once() {
        let board = SteerBoard::default();
        board.push("s", SteerNote::new("first"));
        board.push("s", SteerNote::from_queued("second", 4));

        assert_eq!(board.take_pending("s"), vec![
            SteerNote::new("first"),
            SteerNote::from_queued("second", 4)
        ]);
        assert!(board.take_pending("s").is_empty());
        assert!(board.take_pending("other").is_empty());
    }

    #[test]
    fn finish_run_reports_only_applied_queued_messages_and_resets_the_session() {
        let board = SteerBoard::default();
        board.mark_applied("s", &[
            SteerNote::new("channel"),
            SteerNote::from_queued("a", 2),
        ]);
        board.push("s", SteerNote::from_queued("late", 3));

        assert_eq!(board.finish_run("s"), vec![2]);
        assert!(board.take_pending("s").is_empty());
        assert!(board.finish_run("s").is_empty());
    }

    #[test]
    fn a_note_can_be_withdrawn_only_before_the_loop_takes_it() {
        let board = SteerBoard::default();
        board.push("s", SteerNote::from_queued("first", 1));
        board.push("s", SteerNote::from_queued("second", 2));
        assert!(board.withdraw("s", 1));
        assert!(!board.withdraw("s", 1));
        assert!(!board.withdraw("other", 2));
        assert_eq!(board.take_pending("s"), vec![SteerNote::from_queued(
            "second", 2
        )]);
        assert!(!board.withdraw("s", 2));
    }

    #[test]
    fn applied_lists_what_the_running_reply_read() {
        let board = SteerBoard::default();
        assert!(board.applied("s").is_empty());
        board.mark_applied("s", &[SteerNote::from_queued("a", 2)]);
        assert_eq!(board.applied("s"), vec![2]);
        assert!(board.applied("other").is_empty());
    }

    #[test]
    fn sessions_do_not_share_notes() {
        let board = SteerBoard::default();
        board.push("a", SteerNote::new("for a"));
        board.mark_applied("b", &[SteerNote::from_queued("for b", 1)]);

        assert!(board.take_pending("b").is_empty());
        assert_eq!(board.finish_run("a"), Vec::<u64>::new());
        assert_eq!(board.finish_run("b"), vec![1]);
    }
}
