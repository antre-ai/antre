//! What the model thought before it wrote or called a tool, and for how long.

use std::time::Instant;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Reasoning {
    pub text: String,
    pub ms: u64,
}

/// The reasoning being received. Providers send the whole text again as it grows.
#[derive(Debug, Clone)]
pub(crate) struct LiveReasoning {
    text: String,
    asked_at: Instant,
    started_at: Instant,
    ended_at: Option<Instant>,
}

impl Default for LiveReasoning {
    fn default() -> Self {
        let now = Instant::now();
        Self {
            text: String::new(),
            asked_at: now,
            started_at: now,
            ended_at: None,
        }
    }
}

impl LiveReasoning {
    /// The model was asked again: its next thought counts from here.
    pub(crate) fn ask(&mut self) {
        self.asked_at = Instant::now();
    }

    pub(crate) fn set(&mut self, text: &str) {
        let is_new = self.text.is_empty() || !text.starts_with(self.text.as_str());
        if is_new {
            self.started_at = self.asked_at;
            self.ended_at = None;
        }
        self.text.clear();
        self.text.push_str(text);
    }

    /// The model writes or calls a tool.
    pub(crate) fn end(&mut self) {
        self.ended_at.get_or_insert_with(Instant::now);
    }

    pub(crate) fn current(&self) -> Option<Reasoning> {
        let text = self.text.trim();
        let ended_at = self.ended_at.unwrap_or_else(Instant::now);
        (!text.is_empty()).then(|| Reasoning {
            text: text.to_string(),
            ms: ended_at
                .saturating_duration_since(self.started_at)
                .as_millis() as u64,
        })
    }

    pub(crate) fn take(&mut self) -> Option<Reasoning> {
        let reasoning = self.current();
        self.text.clear();
        reasoning
    }
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use {super::*, std::time::Duration};

    fn aged(mut live: LiveReasoning, by: Duration) -> LiveReasoning {
        live.asked_at -= by;
        live.started_at -= by;
        live.ended_at = live.ended_at.map(|ended_at| ended_at - by);
        live
    }

    #[test]
    fn the_time_stops_when_the_model_writes() {
        let mut live = LiveReasoning::default();
        live.set("why");
        let mut live = aged(live, Duration::from_secs(4));
        live.set("why not");
        live.end();
        let mut live = aged(live, Duration::from_secs(60));
        live.end();
        let reasoning = live.take().unwrap();
        assert_eq!(reasoning.text, "why not");
        assert!((4_000..10_000).contains(&reasoning.ms), "{}", reasoning.ms);
        assert_eq!(live.take(), None);
    }

    #[test]
    fn a_new_thought_counts_from_the_last_question() {
        let mut live = LiveReasoning::default();
        live.set("first");
        live.end();
        let mut live = aged(live, Duration::from_secs(60));
        live.ask();
        live.set("second");
        assert!(live.current().unwrap().ms < 10_000);
    }

    #[test]
    fn blank_reasoning_is_none() {
        let mut live = LiveReasoning::default();
        live.set(" \n");
        assert_eq!(live.current(), None);
    }
}
