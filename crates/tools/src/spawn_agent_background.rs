//! Background sub-agents: running them, recording what they do, and running
//! them again after a restart interrupted them.

use std::sync::Arc;

use {
    antre_agents::runner::RunnerEvent,
    antre_sessions::delegation::TranscriptEntry,
    futures::{
        FutureExt,
        future::{AbortRegistration, Abortable},
    },
    tracing::{info, warn},
};

use {
    super::{BackgroundCompletion, PreparedSpawn, SpawnAgentTool, run_spawned_agent},
    crate::{
        error::Error,
        spawn_agent_tasks::{SpawnTask, SpawnTaskStore, SpawnTaskUpdate},
    },
};

/// Longest tool argument or result kept in a transcript step.
const MAX_STEP_CHARS: usize = 600;
/// Longest final text kept in the transcript; the full text is the result.
const MAX_FINAL_TEXT_CHARS: usize = 4_000;
/// Transcript steps shown to a resumed run.
const RESUME_CONTEXT_STEPS: u32 = 40;

/// What startup recovery did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct ResumeOutcome {
    /// Interrupted tasks started again.
    pub resumed: usize,
    /// Interrupted tasks given up on (no spec, or out of attempts).
    pub failed: usize,
    /// Finished tasks whose outcome is posted to their parent again.
    pub redelivered: usize,
}

fn clip(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut clipped: String = text.chars().take(max).collect();
    clipped.push('…');
    clipped
}

fn value_text(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

/// The transcript step for a runner event, if it is worth keeping.
fn transcript_step(event: &RunnerEvent) -> Option<TranscriptEntry> {
    match event {
        RunnerEvent::ToolCallStart {
            name, arguments, ..
        } => Some(TranscriptEntry::ToolCall {
            name: name.clone(),
            arguments: clip(&value_text(arguments), MAX_STEP_CHARS),
        }),
        RunnerEvent::ToolCallEnd {
            name,
            success,
            error,
            result,
            ..
        } => {
            let summary = error
                .clone()
                .or_else(|| result.as_ref().map(value_text))
                .unwrap_or_default();
            Some(TranscriptEntry::ToolResult {
                name: name.clone(),
                success: *success,
                summary: clip(&summary, MAX_STEP_CHARS),
            })
        },
        RunnerEvent::ToolCallRejected { name, error, .. } => Some(TranscriptEntry::ToolResult {
            name: name.clone(),
            success: false,
            summary: clip(error, MAX_STEP_CHARS),
        }),
        _ => None,
    }
}

/// The message a resumed run starts from: the task, then what the earlier
/// run already did, so it continues instead of starting over.
pub(super) fn resume_prompt(task: &str, attempt: u32, steps: &[TranscriptEntry]) -> String {
    let mut prompt = format!(
        "{task}\n\n---\nThis task was interrupted before it finished (this is attempt {attempt})."
    );
    let done: Vec<String> = steps
        .iter()
        .filter_map(|step| match step {
            TranscriptEntry::ToolCall { name, arguments } => {
                Some(format!("- called `{name}` with {arguments}"))
            },
            TranscriptEntry::ToolResult {
                name,
                success,
                summary,
            } => {
                let outcome = if *success {
                    "ok"
                } else {
                    "failed"
                };
                Some(format!("  `{name}` {outcome}: {summary}"))
            },
            TranscriptEntry::Text { .. } | TranscriptEntry::Note { .. } => None,
        })
        .collect();
    if done.is_empty() {
        prompt.push_str(" No step had completed yet.");
    } else {
        prompt.push_str(" Steps already taken:\n");
        prompt.push_str(&done.join("\n"));
        prompt.push_str(
            "\n\nContinue from where it stopped. Check the current state before repeating a \
             step that changes something.",
        );
    }
    prompt
}

/// Records a running task's steps in order, off the runner's thread.
fn spawn_recorder(
    store: Arc<SpawnTaskStore>,
    task_id: String,
) -> (antre_agents::runner::OnEvent, tokio::task::JoinHandle<()>) {
    let (sender, mut receiver) = tokio::sync::mpsc::unbounded_channel::<RunnerEvent>();
    let handle = tokio::spawn(async move {
        let mut tool_calls = 0;
        while let Some(event) = receiver.recv().await {
            match &event {
                RunnerEvent::Iteration(count) => {
                    store.progress(&task_id, *count, tool_calls).await;
                },
                RunnerEvent::ToolCallStart { .. } => tool_calls += 1,
                _ => {},
            }
            if let Some(step) = transcript_step(&event) {
                store.record_event(&task_id, step).await;
            }
        }
    });
    let on_event: antre_agents::runner::OnEvent = Box::new(move |event| {
        let _ = sender.send(event);
    });
    (on_event, handle)
}

impl SpawnAgentTool {
    /// Run a prepared sub-agent in the background under `entry`'s task id.
    pub(super) fn launch_background(
        &self,
        prepared: PreparedSpawn,
        entry: SpawnTask,
        abort_registration: AbortRegistration,
        resume_steps: Option<Vec<TranscriptEntry>>,
    ) {
        #[cfg(feature = "metrics")]
        {
            use antre_metrics::{gauge, spawn as spawn_metrics};
            gauge!(spawn_metrics::TASKS_IN_FLIGHT).increment(1.0);
        }
        let PreparedSpawn {
            task,
            session_key,
            depth,
            model_id,
            preset_name,
            provider,
            sub_tools,
            system_prompt,
            tool_context,
            runtime_limits,
            account_notice,
            ..
        } = prepared;
        let user_text = match &resume_steps {
            Some(steps) => resume_prompt(&task, entry.attempts, steps),
            None => task.clone(),
        };
        let store = Arc::clone(&self.task_store);
        let on_event = self.on_event.clone();
        let on_background_complete = self.on_background_complete.clone();
        let task_id = entry.id;
        let note = if resume_steps.is_some() {
            format!("resumed (attempt {})", entry.attempts)
        } else {
            "started".to_string()
        };

        tokio::spawn(async move {
            store
                .record_event(&task_id, TranscriptEntry::Note { text: note })
                .await;
            if let Some(text) = account_notice {
                store
                    .record_event(&task_id, TranscriptEntry::Note { text })
                    .await;
            }
            let (recorder, recorder_done) = spawn_recorder(Arc::clone(&store), task_id.clone());
            let result = Abortable::new(
                std::panic::AssertUnwindSafe(run_spawned_agent(
                    provider,
                    sub_tools,
                    system_prompt,
                    user_text,
                    tool_context,
                    runtime_limits,
                    Some(recorder),
                ))
                .catch_unwind(),
                abort_registration,
            )
            .await;
            // The recorder ends once the run, which owns its sender, is gone.
            let _ = recorder_done.await;

            let result = match result {
                Ok(result) => result,
                Err(_aborted) => {
                    store
                        .record_event(&task_id, TranscriptEntry::Note {
                            text: "cancelled".into(),
                        })
                        .await;
                    store
                        .complete(&task_id, SpawnTaskUpdate {
                            text: None,
                            iterations: 0,
                            tool_calls_made: 0,
                            error: Some("cancelled by caller".to_string()),
                        })
                        .await;

                    #[cfg(feature = "metrics")]
                    {
                        use antre_metrics::{counter, gauge, labels, spawn as spawn_metrics};
                        counter!(
                            spawn_metrics::COMPLETED_TOTAL,
                            labels::STATUS => "cancelled"
                        )
                        .increment(1);
                        gauge!(spawn_metrics::TASKS_IN_FLIGHT).decrement(1.0);
                    }

                    if let Some(cb) = on_event {
                        cb(RunnerEvent::SubAgentEnd {
                            task,
                            model: model_id,
                            depth,
                            iterations: 0,
                            tool_calls_made: 0,
                        });
                    }
                    return;
                },
            };

            let update = match result {
                Ok(Ok(result)) => SpawnTaskUpdate {
                    text: Some(result.text),
                    iterations: result.iterations,
                    tool_calls_made: result.tool_calls_made,
                    error: None,
                },
                Ok(Err(err)) => SpawnTaskUpdate {
                    text: None,
                    iterations: 0,
                    tool_calls_made: 0,
                    error: Some(err.to_string()),
                },
                Err(_panic) => {
                    tracing::error!(task_id = %task_id, task = %task, "nonblocking sub-agent panicked");
                    SpawnTaskUpdate {
                        text: None,
                        iterations: 0,
                        tool_calls_made: 0,
                        error: Some("sub-agent panicked".to_string()),
                    }
                },
            };
            let (iterations, tool_calls_made) = (update.iterations, update.tool_calls_made);
            let status_label = if update.error.is_some() {
                "failed"
            } else {
                "completed"
            };
            let final_step = match (&update.text, &update.error) {
                (Some(text), _) => TranscriptEntry::Text {
                    text: clip(text, MAX_FINAL_TEXT_CHARS),
                },
                (None, error) => TranscriptEntry::Note {
                    text: format!("failed: {}", error.clone().unwrap_or_default()),
                },
            };
            store.record_event(&task_id, final_step).await;

            store.complete(&task_id, update).await;
            if let (Some(callback), Some(session_key)) = (on_background_complete, session_key) {
                callback(BackgroundCompletion {
                    task_id: task_id.clone(),
                    session_key,
                });
            }

            info!(
                task_id = %task_id,
                task = %task,
                model = %model_id,
                depth = depth,
                iterations = iterations,
                tool_calls = tool_calls_made,
                preset = ?preset_name,
                status = status_label,
                "nonblocking sub-agent finished"
            );

            #[cfg(feature = "metrics")]
            {
                use antre_metrics::{counter, gauge, labels, spawn as spawn_metrics};
                counter!(
                    spawn_metrics::COMPLETED_TOTAL,
                    labels::STATUS => status_label.to_string()
                )
                .increment(1);
                gauge!(spawn_metrics::TASKS_IN_FLIGHT).decrement(1.0);
            }

            if let Some(cb) = on_event {
                cb(RunnerEvent::SubAgentEnd {
                    task,
                    model: model_id,
                    depth,
                    iterations,
                    tool_calls_made,
                });
            }
        });
    }

    fn announce(&self, task: &SpawnTask) {
        if let (Some(callback), Some(session_key)) =
            (&self.on_background_complete, task.session_key.clone())
        {
            callback(BackgroundCompletion {
                task_id: task.id.clone(),
                session_key,
            });
        }
    }

    /// Start a stopped task again from its stored parameters, telling it
    /// what the earlier run already did.
    async fn relaunch(&self, task: &SpawnTask) -> crate::Result<SpawnTask> {
        let spec = task
            .spec
            .clone()
            .ok_or_else(|| Error::message("this task cannot be run again"))?;
        let prepared = self.prepare_again(&spec).await?;
        let steps: Vec<TranscriptEntry> = self
            .task_store
            .transcript(&task.id, RESUME_CONTEXT_STEPS)
            .await
            .into_iter()
            .map(|event| event.entry)
            .collect();
        let (abort_handle, abort_registration) = futures::future::AbortHandle::new_pair();
        let entry = self
            .task_store
            .restart(&task.id, abort_handle)
            .await
            .ok_or_else(|| Error::message("this task is running or cannot be run again"))?;
        self.launch_background(prepared, entry.clone(), abort_registration, Some(steps));
        #[cfg(feature = "metrics")]
        {
            use antre_metrics::{counter, spawn as spawn_metrics};
            counter!(spawn_metrics::RESUMED_TOTAL).increment(1);
        }
        Ok(entry)
    }

    /// Run a failed or cancelled task again, on the operator's request.
    pub async fn rerun(&self, id: &str) -> crate::Result<SpawnTask> {
        let task = self
            .task_store
            .get(id)
            .await
            .ok_or_else(|| Error::message(format!("spawn task not found: {id}")))?;
        self.relaunch(&task).await
    }

    /// After a restart: start again the tasks it interrupted (up to
    /// `max_attempts` runs each), fail the rest, and post outcomes that never
    /// reached their parent session.
    #[tracing::instrument(skip(self))]
    pub async fn recover(&self, resume: bool, max_attempts: u32) -> ResumeOutcome {
        let mut outcome = ResumeOutcome::default();
        for task in self.task_store.hydrate().await {
            let attempts_left = task.attempts < max_attempts.max(1);
            if resume && attempts_left && task.spec.is_some() {
                match self.relaunch(&task).await {
                    Ok(_) => {
                        outcome.resumed += 1;
                        continue;
                    },
                    Err(error) => {
                        warn!(task_id = %task.id, %error, "could not resume delegated task");
                    },
                }
            }
            let reason = if resume && !attempts_left {
                format!(
                    "interrupted by a restart; not resumed after {} attempts",
                    task.attempts
                )
            } else {
                "interrupted by a restart".to_string()
            };
            self.task_store
                .record_event(&task.id, TranscriptEntry::Note {
                    text: reason.clone(),
                })
                .await;
            if let Some(failed) = self.task_store.fail(&task.id, reason).await {
                self.announce(&failed);
                outcome.failed += 1;
            }
        }
        for task in self.task_store.undelivered().await {
            self.announce(&task);
            outcome.redelivered += 1;
        }
        if outcome != ResumeOutcome::default() {
            info!(
                resumed = outcome.resumed,
                failed = outcome.failed,
                redelivered = outcome.redelivered,
                "recovered delegated tasks after restart"
            );
        }
        outcome
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn resume_prompt_lists_the_steps_already_taken() {
        let steps = [
            TranscriptEntry::Note {
                text: "started".into(),
            },
            TranscriptEntry::ToolCall {
                name: "exec".into(),
                arguments: r#"{"command":"ls"}"#.into(),
            },
            TranscriptEntry::ToolResult {
                name: "exec".into(),
                success: true,
                summary: "a.txt".into(),
            },
        ];
        let prompt = resume_prompt("list files", 2, &steps);
        assert!(prompt.starts_with("list files\n"));
        assert!(prompt.contains("attempt 2"));
        assert!(prompt.contains(r#"- called `exec` with {"command":"ls"}"#));
        assert!(prompt.contains("`exec` ok: a.txt"));
        assert!(!prompt.contains("started"));

        let fresh = resume_prompt("list files", 2, &[]);
        assert!(fresh.contains("No step had completed yet."));
    }

    #[test]
    fn transcript_steps_are_clipped_and_skip_noise() {
        let long = "x".repeat(MAX_STEP_CHARS + 50);
        let step = transcript_step(&RunnerEvent::ToolCallEnd {
            id: "1".into(),
            name: "read".into(),
            success: true,
            error: None,
            result: Some(serde_json::Value::String(long)),
        })
        .unwrap();
        let TranscriptEntry::ToolResult { summary, .. } = step else {
            panic!("expected a tool result");
        };
        assert_eq!(summary.chars().count(), MAX_STEP_CHARS + 1);
        assert!(transcript_step(&RunnerEvent::Thinking).is_none());
        assert!(transcript_step(&RunnerEvent::Iteration(2)).is_none());
    }
}
