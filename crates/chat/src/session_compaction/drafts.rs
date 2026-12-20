//! Summaries written in the background, at most one per session.

use std::{
    collections::HashMap,
    future::Future,
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use {
    antre_sessions::compaction::context_fingerprint,
    serde_json::Value,
    tokio::{sync::watch, task::AbortHandle},
};

use crate::{
    compaction_request::CompactionRequest,
    compaction_run::{Summary, message_tokens, settled_len},
};

/// Long enough for a slow model to read a full context.
const DRAFT_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// The end of a background summary.
#[derive(Debug, Clone)]
pub(crate) struct Draft {
    /// The summary, or why there is none.
    pub summary: Result<Summary, String>,
    /// Memory notes were saved from the same snapshot.
    pub notes_saved: bool,
}

type Ready = watch::Receiver<Option<Arc<Draft>>>;

struct Slot {
    request: CompactionRequest,
    covered: usize,
    fingerprint: u64,
    ready: Ready,
    task: AbortHandle,
}

impl Slot {
    /// Whether this summary still describes the start of `history`, with no
    /// more than `max_late_tokens` after it, which the switch keeps verbatim.
    fn fits(&self, request: &CompactionRequest, history: &[Value], max_late_tokens: u64) -> bool {
        let Some((covered, late)) = history.split_at_checked(self.covered) else {
            return false;
        };
        self.request == *request
            && late.iter().map(message_tokens).sum::<u64>() <= max_late_tokens
            && context_fingerprint(covered) == self.fingerprint
    }

    fn result(&self) -> Option<Arc<Draft>> {
        self.ready.borrow().clone()
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// A summary being written, or already there.
pub(crate) struct PendingDraft {
    ready: Ready,
    /// It was ready when asked for.
    pub precomputed: bool,
}

impl PendingDraft {
    /// `None` when the summary was dropped before it was done.
    pub(crate) async fn wait(mut self) -> Option<Arc<Draft>> {
        self.ready
            .wait_for(Option::is_some)
            .await
            .ok()
            .and_then(|draft| draft.clone())
    }
}

#[derive(Default)]
pub(crate) struct DraftSlots {
    slots: Mutex<HashMap<String, Slot>>,
    /// What the `PreCompact` hooks last asked of each session's summary. A
    /// draft written with it fits when they ask the same again.
    hook_texts: Mutex<HashMap<String, String>>,
}

impl DraftSlots {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Slot>> {
        self.slots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn remember_hook(&self, session_key: &str, text: Option<String>) {
        let mut texts = self
            .hook_texts
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        match text {
            Some(text) => texts.insert(session_key.to_string(), text),
            None => texts.remove(session_key),
        };
    }

    pub(crate) fn hook_text(&self, session_key: &str) -> Option<String> {
        self.hook_texts
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(session_key)
            .cloned()
    }

    /// The session's summary when it still fits `history`, else a new one
    /// from `write`, which gets the messages to cover and whether memory notes
    /// were already saved from them. A failed one is only written again with
    /// `retry_failed`, so a provider that is down is not called every turn.
    pub(crate) fn obtain<Write, Writing>(
        &self,
        session_key: &str,
        request: &CompactionRequest,
        history: &[Value],
        max_late_tokens: u64,
        retry_failed: bool,
        write: Write,
    ) -> PendingDraft
    where
        Write: FnOnce(Vec<Value>, bool) -> Writing,
        Writing: Future<Output = Draft> + Send + 'static,
    {
        let mut slots = self.lock();
        let mut notes_saved = false;
        if let Some(slot) = slots.get(session_key)
            && slot.fits(request, history, max_late_tokens)
        {
            let result = slot.result();
            match &result {
                Some(draft) if draft.summary.is_err() && retry_failed => {
                    notes_saved = draft.notes_saved;
                },
                _ => {
                    return PendingDraft {
                        ready: slot.ready.clone(),
                        precomputed: result.is_some(),
                    };
                },
            }
        }

        let covered = settled_len(history);
        let snapshot = history[..covered].to_vec();
        let fingerprint = context_fingerprint(&snapshot);
        let (sender, ready) = watch::channel(None);
        let writing = write(snapshot, notes_saved);
        let task = tokio::spawn(async move {
            let draft = tokio::time::timeout(DRAFT_TIMEOUT, writing)
                .await
                .unwrap_or_else(|_| Draft {
                    summary: Err("the summary took too long".to_string()),
                    notes_saved,
                });
            let _ = sender.send(Some(Arc::new(draft)));
        });
        slots.insert(session_key.to_string(), Slot {
            request: request.clone(),
            covered,
            fingerprint,
            ready: ready.clone(),
            task: task.abort_handle(),
        });
        PendingDraft {
            ready,
            precomputed: false,
        }
    }

    /// Forget the session's summary and stop writing it.
    pub(crate) fn discard(&self, session_key: &str) {
        self.lock().remove(session_key);
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        serde_json::json,
        std::sync::atomic::{AtomicUsize, Ordering},
    };

    #[derive(Default)]
    struct Fixture {
        slots: DraftSlots,
        calls: Arc<AtomicUsize>,
    }

    impl Fixture {
        fn obtain(&self, key: &str, history: &[Value], retry: bool, ok: bool) -> PendingDraft {
            self.obtain_for(key, &CompactionRequest::default(), history, retry, ok)
        }

        fn obtain_for(
            &self,
            key: &str,
            request: &CompactionRequest,
            history: &[Value],
            retry: bool,
            ok: bool,
        ) -> PendingDraft {
            let calls = Arc::clone(&self.calls);
            self.slots
                .obtain(key, request, history, 1_000, retry, move |messages, _| {
                    let number = calls.fetch_add(1, Ordering::SeqCst) + 1;
                    async move {
                        Draft {
                            summary: ok
                                .then(|| Summary {
                                    text: format!("summary {number}"),
                                    covered: messages.len(),
                                    input_tokens: 0,
                                    output_tokens: 0,
                                    model: "test::writer".into(),
                                })
                                .ok_or_else(|| "down".to_string()),
                            notes_saved: true,
                        }
                    }
                })
        }

        fn calls(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }
    }

    fn history(count: usize) -> Vec<Value> {
        (0..count)
            .map(|index| json!({"role": "user", "content": format!("message {index}")}))
            .collect()
    }

    async fn text(pending: PendingDraft) -> String {
        pending.wait().await.unwrap().summary.clone().unwrap().text
    }

    #[tokio::test]
    async fn a_summary_is_written_once_and_survives_later_messages() {
        let fixture = Fixture::default();
        let first = fixture.obtain("s", &history(4), false, true);
        assert!(!first.precomputed);
        assert_eq!(text(first).await, "summary 1");

        let later = fixture.obtain("s", &history(6), true, true);
        assert!(later.precomputed);
        let draft = later.wait().await.unwrap();
        assert_eq!(draft.summary.as_ref().unwrap().covered, 4);
        assert_eq!(fixture.calls(), 1);
    }

    #[tokio::test]
    async fn an_unfinished_summary_is_joined_not_started_again() {
        let slots = DraftSlots::default();
        let request = CompactionRequest::default();
        let (open, gate) = tokio::sync::oneshot::channel::<()>();
        let messages = history(3);
        let _ = slots.obtain("s", &request, &messages, 1_000, false, |_, _| async move {
            let _ = gate.await;
            Draft {
                summary: Err("slow".into()),
                notes_saved: false,
            }
        });
        let joined = slots.obtain("s", &request, &messages, 1_000, true, |_, _| async {
            panic!("a second summary was started")
        });
        assert!(!joined.precomputed);
        open.send(()).unwrap();
        assert_eq!(joined.wait().await.unwrap().summary, Err("slow".into()));
    }

    #[tokio::test]
    async fn a_summary_that_no_longer_matches_is_written_again() {
        let fixture = Fixture::default();
        let original = history(5);
        let _ = fixture.obtain("s", &original, false, true);

        let mut edited = original.clone();
        edited[2]["content"] = json!("edited");
        assert_eq!(
            text(fixture.obtain("s", &edited, false, true)).await,
            "summary 2"
        );

        let rewound = history(3);
        assert_eq!(
            text(fixture.obtain("s", &rewound, false, true)).await,
            "summary 3"
        );

        let compacted = vec![json!({"role": "user", "content": "[Conversation Summary]\n\nx"})];
        assert_eq!(
            text(fixture.obtain("s", &compacted, false, true)).await,
            "summary 4"
        );

        let instructions = CompactionRequest {
            instructions: Some("Keep test names".into()),
            ..CompactionRequest::default()
        };
        let asked = fixture.obtain_for("s", &instructions, &compacted, false, true);
        assert_eq!(text(asked).await, "summary 5");
    }

    #[tokio::test]
    async fn a_summary_left_far_behind_is_written_again() {
        let fixture = Fixture::default();
        let mut messages = history(3);
        let _ = fixture.obtain("s", &messages, false, true);
        messages.push(json!({"role": "user", "content": "x".repeat(8_000)}));
        let draft = fixture.obtain("s", &messages, false, true).wait().await;
        assert_eq!(draft.unwrap().summary.as_ref().unwrap().covered, 4);
    }

    #[tokio::test]
    async fn a_fork_does_not_inherit_the_summary() {
        let fixture = Fixture::default();
        let messages = history(4);
        let _ = fixture.obtain("parent", &messages, false, true);
        let fork = fixture.obtain("fork", &messages[..2], false, true);
        let draft = fork.wait().await.unwrap();
        assert_eq!(draft.summary.as_ref().unwrap().covered, 2);
        assert_eq!(fixture.calls(), 2);
    }

    #[tokio::test]
    async fn a_failure_is_only_retried_at_the_trigger() {
        let fixture = Fixture::default();
        let messages = history(4);
        let failed = fixture.obtain("s", &messages, false, false).wait().await;
        assert!(failed.unwrap().summary.is_err());
        let again = fixture.obtain("s", &messages, false, true).wait().await;
        assert!(again.unwrap().summary.is_err());
        assert_eq!(fixture.calls(), 1);
        assert_eq!(
            text(fixture.obtain("s", &messages, true, true)).await,
            "summary 2"
        );
    }

    #[tokio::test]
    async fn discarding_stops_the_writing() {
        let slots = DraftSlots::default();
        let pending = slots.obtain(
            "s",
            &CompactionRequest::default(),
            &history(2),
            1_000,
            false,
            |_, _| std::future::pending(),
        );
        slots.discard("s");
        assert!(pending.wait().await.is_none());
    }
}
