//! Whether a compaction made enough room to be worth it.

use serde_json::Value;

use crate::{auto_compact::CompactionTrigger, compaction_run::message_tokens};

/// Sizes are estimates of the messages alone. What the prompt and the tools
/// take is not in them: a context they fill is caught by `health`.
pub(super) struct Room {
    before: u64,
    trigger: CompactionTrigger,
    /// The user asked for it, and gets what can be done.
    manual: bool,
}

impl Room {
    pub(super) fn new(history: &[Value], trigger: CompactionTrigger, manual: bool) -> Self {
        Self {
            before: tokens(history),
            trigger,
            manual,
        }
    }

    pub(super) fn before(&self) -> u64 {
        self.before
    }

    /// No need to free more.
    pub(super) fn is_enough(&self, kept: &[Value]) -> bool {
        let after = tokens(kept);
        after <= self.trigger.warm_up_point() && (self.manual || self.freed(after))
    }

    /// Enough to keep once nothing more can be freed.
    pub(super) fn is_acceptable(&self, kept: &[Value]) -> bool {
        let after = tokens(kept);
        let under = after < self.trigger.threshold;
        if self.manual {
            under || self.freed(after)
        } else {
            under && self.freed(after)
        }
    }

    /// At least a tenth is gone, or what is left is small anyway.
    fn freed(&self, after: u64) -> bool {
        after <= self.before / 10 * 9 || after <= self.trigger.threshold / 10
    }
}

pub(super) fn tokens(messages: &[Value]) -> u64 {
    messages.iter().map(message_tokens).sum()
}

#[cfg(test)]
mod tests {
    use {super::*, antre_config::CompactionConfig, serde_json::json};

    /// About `tokens` tokens in one message.
    fn message(tokens: usize) -> Vec<Value> {
        vec![json!({"role": "user", "content": "x".repeat(tokens * 4)})]
    }

    /// Compacts at 100,000 tokens, prepares at 80,000.
    fn room(before: usize, manual: bool) -> Room {
        let config = CompactionConfig {
            max_context_tokens: 100_000,
            ..CompactionConfig::default()
        };
        let trigger = CompactionTrigger::new(1_000_000, None, &config);
        Room::new(&message(before), trigger, manual)
    }

    #[test]
    fn a_context_still_near_its_limit_is_not_enough() {
        assert!(room(120_000, false).is_enough(&message(40_000)));
        assert!(!room(120_000, false).is_enough(&message(90_000)));
        assert!(room(120_000, false).is_acceptable(&message(90_000)));
        assert!(!room(120_000, false).is_acceptable(&message(101_000)));
    }

    #[test]
    fn an_automatic_compaction_must_free_a_tenth() {
        assert!(!room(60_000, false).is_enough(&message(58_000)));
        assert!(!room(60_000, false).is_acceptable(&message(58_000)));
        assert!(room(60_000, true).is_enough(&message(58_000)));
        // Nothing to gain on a context this small.
        assert!(room(300, false).is_enough(&message(400)));
    }

    #[test]
    fn a_manual_one_keeps_what_it_could_free() {
        assert!(room(500_000, true).is_acceptable(&message(200_000)));
        assert!(!room(500_000, true).is_acceptable(&message(499_000)));
    }
}
