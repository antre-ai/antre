//! Turn-level "no progress" guard — the companion to the tool-call reflex
//! loop detector in [`crate::tool_loop_detector`].
//!
//! Where [`crate::tool_loop_detector::ToolLoopDetector`] catches a single run
//! that keeps emitting the same failing tool call, this catches the
//! higher-level pattern that runtime re-prompts can drive: an agent that keeps
//! ending consecutive *turns* without any tool call and with near-identical
//! text, making no real progress. Two separate mechanisms re-prompt such an
//! agent — in-run auto-continuation and cross-turn goal pursuit — and both
//! would otherwise restart it indefinitely (observed: the same terminal status
//! message repeated more than a thousand times over several days).
//!
//! The detector is pure: it records a normalized fingerprint of each terminal
//! turn and reports whether the recent window has stagnated. The caller
//! decides what to do (stop auto-continuing, block a goal, emit telemetry).
//!
//! A turn that makes at least one tool call counts as progress and resets the
//! window — this is the false-positive guard: an agent polling a status with a
//! tool each turn is working, not stuck.

use std::collections::VecDeque;

/// Longest prefix of a normalized turn compared for similarity. Terminal
/// status messages that drive a stagnation loop are short; this only bounds
/// the cost of the edit-distance comparison on a pathologically long turn.
const MAX_COMPARE_CHARS: usize = 1_024;

/// How a finished turn moved the no-progress window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TurnProgress {
    /// The agent is still making progress (or there is not yet enough history
    /// to judge). Keep re-prompting as usual.
    Progressing,
    /// Stagnation was detected for the first time in the current episode.
    /// Callers stop re-prompting and should record this once (telemetry).
    JustStagnated,
    /// Stagnation is still in effect from an earlier detection. Callers keep
    /// the re-prompts cut, without re-counting the trip.
    StillStagnated,
}

impl TurnProgress {
    /// Whether re-prompting should be cut because the agent is not progressing.
    #[must_use]
    pub fn is_stagnating(self) -> bool {
        matches!(self, Self::JustStagnated | Self::StillStagnated)
    }
}

/// Rolling turn-level stagnation detector.
#[derive(Debug)]
pub struct TurnStagnationDetector {
    /// Normalized text of the recent terminal (no-tool-call) turns.
    recent: VecDeque<String>,
    /// Consecutive no-progress turns that trip the guard. `< 2` disables it:
    /// at least two comparable turns are needed to judge similarity.
    window: usize,
    /// Similarity in `0.0..=1.0` at or above which two normalized turns count
    /// as the same.
    threshold: f64,
    /// Whether the current stagnation episode has already been reported, so a
    /// trip is counted once and not on every turn it persists.
    reported: bool,
}

impl TurnStagnationDetector {
    /// Create a detector. `window` is the number of consecutive no-progress
    /// turns that trip the guard (`0` or `1` disables it). `similarity_percent`
    /// is the match threshold as a percentage, clamped to `0..=100`.
    #[must_use]
    pub fn new(window: usize, similarity_percent: u32) -> Self {
        Self {
            recent: VecDeque::with_capacity(window.max(1)),
            window,
            threshold: threshold(similarity_percent),
            reported: false,
        }
    }

    /// Whether the guard is active. A window below two cannot compare turns.
    #[must_use]
    pub fn is_enabled(&self) -> bool {
        self.window >= 2
    }

    /// Apply new settings without losing the turns already seen. A shorter
    /// window keeps the latest ones.
    pub fn reconfigure(&mut self, window: usize, similarity_percent: u32) {
        self.window = window;
        self.threshold = threshold(similarity_percent);
    }

    /// Forget the recent window. Called when the agent makes progress so a new
    /// stagnation episode starts fresh.
    pub fn reset(&mut self) {
        self.recent.clear();
        self.reported = false;
    }

    /// Record a finished turn and report how it moved the window.
    ///
    /// `used_tools` is `true` when the turn made at least one tool call: that
    /// counts as progress and resets the window. Otherwise the turn's text
    /// joins the window and the guard trips once the last `window` turns are
    /// all mutually near-identical.
    pub fn observe_turn(&mut self, text: &str, used_tools: bool) -> TurnProgress {
        if !self.is_enabled() {
            return TurnProgress::Progressing;
        }
        if used_tools {
            self.reset();
            return TurnProgress::Progressing;
        }
        self.recent.push_back(normalize_turn_text(text));
        while self.recent.len() > self.window {
            self.recent.pop_front();
        }
        if self.recent.len() < self.window || !self.all_similar() {
            self.reported = false;
            return TurnProgress::Progressing;
        }
        if self.reported {
            TurnProgress::StillStagnated
        } else {
            self.reported = true;
            TurnProgress::JustStagnated
        }
    }

    /// Whether every turn in the window is near-identical to the newest one.
    fn all_similar(&self) -> bool {
        let Some(newest) = self.recent.back() else {
            return false;
        };
        self.recent
            .iter()
            .all(|earlier| similarity(earlier, newest) >= self.threshold)
    }
}

fn threshold(similarity_percent: u32) -> f64 {
    f64::from(similarity_percent.min(100)) / 100.0
}

/// Normalize a turn's text for comparison: trim, and collapse every run of
/// whitespace (including newlines) to a single space. Case is kept because it
/// can carry meaning.
#[must_use]
pub fn normalize_turn_text(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Similarity of two normalized strings in `0.0..=1.0`, as one minus the
/// Levenshtein edit distance over the longer length. Inputs are compared up to
/// [`MAX_COMPARE_CHARS`] to bound cost.
#[must_use]
fn similarity(a: &str, b: &str) -> f64 {
    if a == b {
        return 1.0;
    }
    let a: Vec<char> = a.chars().take(MAX_COMPARE_CHARS).collect();
    let b: Vec<char> = b.chars().take(MAX_COMPARE_CHARS).collect();
    let longest = a.len().max(b.len());
    if longest == 0 {
        return 1.0;
    }
    let distance = levenshtein(&a, &b);
    1.0 - (distance as f64 / longest as f64)
}

/// Levenshtein edit distance over two character slices, two-row DP.
fn levenshtein(a: &[char], b: &[char]) -> usize {
    if a.is_empty() {
        return b.len();
    }
    if b.is_empty() {
        return a.len();
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut curr: Vec<usize> = vec![0; b.len() + 1];
    for (i, ca) in a.iter().enumerate() {
        curr[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let cost = usize::from(ca != cb);
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATUS: &str = "Both jobs are still in progress. I will check again shortly.";

    #[test]
    fn window_below_two_disables_detection() {
        let mut d = TurnStagnationDetector::new(1, 90);
        assert!(!d.is_enabled());
        for _ in 0..10 {
            assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        }
    }

    #[test]
    fn identical_terminal_turns_trip_the_guard_at_the_window() {
        let mut d = TurnStagnationDetector::new(5, 90);
        for _ in 0..4 {
            assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        }
        // The fifth consecutive near-identical no-tool turn trips it.
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::JustStagnated);
        // It stays tripped without re-counting.
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::StillStagnated);
        assert!(d.observe_turn(STATUS, false).is_stagnating());
    }

    #[test]
    fn whitespace_only_differences_still_count_as_identical() {
        let mut d = TurnStagnationDetector::new(3, 90);
        assert_eq!(
            d.observe_turn("still   working\n\non it", false),
            TurnProgress::Progressing
        );
        assert_eq!(
            d.observe_turn("still working on it", false),
            TurnProgress::Progressing
        );
        assert_eq!(
            d.observe_turn("still working   on it\t", false),
            TurnProgress::JustStagnated
        );
    }

    #[test]
    fn near_identical_text_above_threshold_trips() {
        // A status whose only change is a small counter is still stagnation.
        let mut d = TurnStagnationDetector::new(3, 90);
        assert_eq!(
            d.observe_turn("Waiting on both jobs. Checked 10 times so far.", false),
            TurnProgress::Progressing
        );
        assert_eq!(
            d.observe_turn("Waiting on both jobs. Checked 11 times so far.", false),
            TurnProgress::Progressing
        );
        assert_eq!(
            d.observe_turn("Waiting on both jobs. Checked 12 times so far.", false),
            TurnProgress::JustStagnated
        );
    }

    #[test]
    fn genuinely_different_turns_do_not_trip() {
        let mut d = TurnStagnationDetector::new(3, 90);
        assert_eq!(
            d.observe_turn("Opened the config file and read the schema.", false),
            TurnProgress::Progressing
        );
        assert_eq!(
            d.observe_turn("Wrote the new detector module and its tests.", false),
            TurnProgress::Progressing
        );
        assert_eq!(
            d.observe_turn("Ran the suite; two tests fail on timing.", false),
            TurnProgress::Progressing
        );
    }

    #[test]
    fn a_tool_call_turn_resets_the_window() {
        let mut d = TurnStagnationDetector::new(3, 90);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        // The agent ran a tool this turn → progress, window cleared.
        assert_eq!(d.observe_turn("", true), TurnProgress::Progressing);
        // It takes a fresh window of no-tool turns to trip again.
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::JustStagnated);
    }

    #[test]
    fn a_different_turn_breaks_a_forming_streak() {
        let mut d = TurnStagnationDetector::new(3, 90);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        // A genuinely different no-tool turn slides into the window and breaks
        // the "all similar" condition.
        assert_eq!(
            d.observe_turn("Found the bug: the lock was held across the await.", false),
            TurnProgress::Progressing
        );
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        // Only now are the last three all near-identical again.
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::JustStagnated);
    }

    #[test]
    fn new_settings_apply_to_the_turns_already_seen() {
        let mut d = TurnStagnationDetector::new(5, 90);
        for _ in 0..3 {
            assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        }
        d.reconfigure(3, 90);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::JustStagnated);

        let mut d = TurnStagnationDetector::new(2, 90);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        d.reconfigure(4, 90);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::JustStagnated);
    }

    #[test]
    fn reset_clears_the_reported_flag() {
        let mut d = TurnStagnationDetector::new(2, 90);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::JustStagnated);
        d.reset();
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::Progressing);
        assert_eq!(d.observe_turn(STATUS, false), TurnProgress::JustStagnated);
    }

    #[test]
    fn similarity_is_one_for_equal_and_scales_with_edits() {
        assert!((similarity("abc", "abc") - 1.0).abs() < f64::EPSILON);
        assert!((similarity("", "") - 1.0).abs() < f64::EPSILON);
        assert!((similarity("abc", "") - 0.0).abs() < f64::EPSILON);
        // One substitution out of four characters → 0.75.
        assert!((similarity("abcd", "abce") - 0.75).abs() < 1e-9);
    }
}
