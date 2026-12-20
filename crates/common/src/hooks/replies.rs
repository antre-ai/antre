//! What the handlers of one event answer together, for the events whose
//! plain output counts: a refusal, and the text they give the model.

use std::time::Instant;

use tracing::{info, warn};

use super::{HandlerEntry, HookAction, HookEvent, HookPayload, HookRegistry};

const CUT_MARKER: &str = "\n[cut: the hook wrote more than is kept]";

/// The answers of every handler of an event.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct HookReplies {
    /// Why a handler refused. Always `None` for a read-only event.
    pub refusal: Option<String>,
    context: Vec<String>,
}

impl HookReplies {
    /// The texts of all handlers, in order, in at most `max_chars` characters.
    #[must_use]
    pub fn context(&self, max_chars: usize) -> Option<String> {
        let text = self.context.join("\n\n");
        if text.is_empty() {
            return None;
        }
        if text.chars().count() <= max_chars {
            return Some(text);
        }
        let kept = max_chars.saturating_sub(CUT_MARKER.chars().count());
        Some(text.chars().take(kept).chain(CUT_MARKER.chars()).collect())
    }

    fn add(&mut self, action: HookAction) {
        if let HookAction::AddContext(text) = action
            && !text.trim().is_empty()
        {
            self.context.push(text.trim().to_string());
        }
    }
}

impl HookRegistry {
    /// Dispatch `payload` and keep what each handler wrote, which
    /// [`HookRegistry::dispatch`] drops. The rest is the same: a read-only
    /// event cannot be refused and runs its handlers in parallel, any other
    /// stops at the first refusal, failures are logged and let the event go
    /// on, and a dry run applies nothing.
    pub async fn dispatch_for_replies(&self, payload: &HookPayload) -> HookReplies {
        let event = payload.event();
        let mut replies = HookReplies::default();
        let Some(handlers) = self.handlers.get(&event) else {
            return replies;
        };
        if event.is_read_only() {
            let calls = handlers
                .iter()
                .map(|entry| self.call_for_reply(entry, event, payload));
            for action in futures::future::join_all(calls).await.into_iter().flatten() {
                replies.add(action);
            }
            return replies;
        }
        for entry in handlers {
            match self.call_for_reply(entry, event, payload).await {
                Some(HookAction::Block(reason)) => {
                    replies.refusal = Some(reason);
                    break;
                },
                Some(action) => replies.add(action),
                None => {},
            }
        }
        replies
    }

    /// The answer of one handler; `None` when it did not run, failed or must
    /// not be applied.
    async fn call_for_reply(
        &self,
        entry: &HandlerEntry,
        event: HookEvent,
        payload: &HookPayload,
    ) -> Option<HookAction> {
        if self.check_circuit_breaker(entry) {
            return None;
        }
        let handler = entry.handler.name();
        let start = Instant::now();
        match entry.handler.handle(event, payload).await {
            Ok(action) => {
                entry.stats.record_success(start.elapsed());
                if self.dry_run && !matches!(action, HookAction::Continue) {
                    info!(handler, %event, ?action, "hook answer (dry-run, not applied)");
                    return None;
                }
                Some(action)
            },
            Err(error) => {
                entry.stats.record_failure(start.elapsed());
                warn!(handler, %event, %error, "hook handler failed");
                None
            },
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    use async_trait::async_trait;

    use {
        super::*,
        crate::{
            error::{Error, Result},
            hooks::{CompactTrigger, HookHandler, SessionStartSource},
        },
    };

    struct Answering {
        events: Vec<HookEvent>,
        answer: fn() -> Result<HookAction>,
        calls: AtomicUsize,
    }

    #[async_trait]
    impl HookHandler for Answering {
        fn name(&self) -> &str {
            "answering"
        }

        fn events(&self) -> &[HookEvent] {
            &self.events
        }

        async fn handle(&self, _event: HookEvent, _payload: &HookPayload) -> Result<HookAction> {
            self.calls.fetch_add(1, Ordering::Relaxed);
            (self.answer)()
        }
    }

    fn register(registry: &mut HookRegistry, answer: fn() -> Result<HookAction>) -> Arc<Answering> {
        let handler = Arc::new(Answering {
            events: vec![HookEvent::BeforeCompaction, HookEvent::SessionStart],
            answer,
            calls: AtomicUsize::new(0),
        });
        registry.register(Arc::clone(&handler) as Arc<dyn HookHandler>);
        handler
    }

    fn pre_compact() -> HookPayload {
        HookPayload::BeforeCompaction {
            session_key: "main".into(),
            message_count: 3,
            trigger: CompactTrigger::Auto,
            custom_instructions: String::new(),
        }
    }

    fn session_start() -> HookPayload {
        HookPayload::SessionStart {
            session_key: "main".into(),
            source: SessionStartSource::Compact,
            channel: None,
        }
    }

    fn says(text: &str) -> Result<HookAction> {
        Ok(HookAction::AddContext(text.into()))
    }

    #[tokio::test]
    async fn texts_are_joined_and_a_failure_is_passed_over() {
        let mut registry = HookRegistry::new();
        register(&mut registry, || says(" first \n"));
        register(&mut registry, || Err(Error::message("boom")));
        register(&mut registry, || says("  "));
        register(&mut registry, || says("second"));
        for payload in [pre_compact(), session_start()] {
            let replies = registry.dispatch_for_replies(&payload).await;
            assert_eq!(replies.refusal, None);
            assert_eq!(replies.context(100).unwrap(), "first\n\nsecond");
        }
    }

    #[tokio::test]
    async fn the_first_refusal_stops_the_others() {
        let mut registry = HookRegistry::new();
        register(&mut registry, || Ok(HookAction::Block("not now".into())));
        let after = register(&mut registry, || says("late"));
        let replies = registry.dispatch_for_replies(&pre_compact()).await;
        assert_eq!(replies.refusal.as_deref(), Some("not now"));
        assert_eq!(after.calls.load(Ordering::Relaxed), 0);
    }

    #[tokio::test]
    async fn a_read_only_event_cannot_be_refused() {
        let mut registry = HookRegistry::new();
        register(&mut registry, || Ok(HookAction::Block("no".into())));
        register(&mut registry, || says("context"));
        let replies = registry.dispatch_for_replies(&session_start()).await;
        assert_eq!(replies.refusal, None);
        assert_eq!(replies.context(100).unwrap(), "context");
    }

    #[tokio::test]
    async fn a_dry_run_applies_nothing() {
        let mut registry = HookRegistry::new().with_dry_run(true);
        register(&mut registry, || Ok(HookAction::Block("no".into())));
        register(&mut registry, || says("context"));
        let replies = registry.dispatch_for_replies(&pre_compact()).await;
        assert_eq!(replies, HookReplies::default());
        assert_eq!(replies.context(100), None);
    }

    #[tokio::test]
    async fn the_ordinary_dispatch_ignores_texts() {
        let mut registry = HookRegistry::new();
        register(&mut registry, || says("context"));
        for payload in [pre_compact(), session_start()] {
            let action = registry.dispatch(&payload).await.unwrap();
            assert!(matches!(action, HookAction::Continue), "{action:?}");
        }
    }

    #[test]
    fn a_long_text_is_cut_with_a_marker() {
        let replies = HookReplies {
            refusal: None,
            context: vec!["é".repeat(200)],
        };
        let text = replies.context(100).unwrap();
        assert_eq!(text.chars().count(), 100);
        assert!(text.ends_with(CUT_MARKER));
        assert_eq!(replies.context(200).unwrap(), "é".repeat(200));
    }
}
