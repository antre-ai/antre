//! The provider account a scheduled agent turn runs with.

use std::{future::Future, pin::Pin, sync::Arc};

use antre_common::model_provider::leaves_provider;

use crate::{Result, types::CronPayload};

/// Turns the account (id or slug) chosen next to a model into its id, or
/// fails when that provider has no such account.
pub type AccountCheckFn = Arc<
    dyn Fn(Option<String>, String) -> Pin<Box<dyn Future<Output = Result<String>> + Send>>
        + Send
        + Sync,
>;

impl CronPayload {
    /// The model and account of an agent turn.
    #[must_use]
    pub fn model_and_account(&self) -> (Option<&str>, Option<&str>) {
        match self {
            Self::AgentTurn {
                model, account_id, ..
            } => (model.as_deref(), account_id.as_deref()),
            Self::SystemEvent { .. } => (None, None),
        }
    }
}

/// Make the account of a new or edited payload the one to store. `before` is
/// the job's payload when it already exists: an account nobody touched is
/// kept even when it was deleted since, and dropped when the model moved to
/// another provider.
pub(crate) async fn settle(
    check: Option<&AccountCheckFn>,
    payload: &mut CronPayload,
    before: Option<&CronPayload>,
) -> Result<()> {
    let CronPayload::AgentTurn {
        model, account_id, ..
    } = payload
    else {
        return Ok(());
    };
    let Some(chosen) = account_id
        .take()
        .map(|account| account.trim().to_string())
        .filter(|account| !account.is_empty())
    else {
        return Ok(());
    };
    let (old_model, old_account) = before.map_or((None, None), CronPayload::model_and_account);
    if old_account == Some(chosen.as_str()) {
        *account_id = (!leaves_provider(old_model, model.as_deref())).then_some(chosen);
        return Ok(());
    }
    *account_id = Some(match check {
        Some(check) => check(model.clone(), chosen).await?,
        None => chosen,
    });
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, crate::Error, serde_json::json};

    fn turn(model: &str, account: &str) -> CronPayload {
        serde_json::from_value(json!({
            "kind": "agentTurn", "message": "hi", "model": model, "accountId": account,
        }))
        .unwrap()
    }

    /// Knows one account, `work`.
    fn check() -> AccountCheckFn {
        Arc::new(|_, account| {
            Box::pin(async move {
                (account == "work" || account == "acc_work")
                    .then(|| "acc_work".to_string())
                    .ok_or_else(|| Error::message("unknown account"))
            })
        })
    }

    async fn settled(
        mut payload: CronPayload,
        before: Option<&CronPayload>,
    ) -> Result<Option<String>> {
        settle(Some(&check()), &mut payload, before).await?;
        Ok(payload.model_and_account().1.map(String::from))
    }

    #[tokio::test]
    async fn a_new_choice_is_checked_and_stored_as_an_id() {
        let stored = settled(turn("kimi-code::k3", "work"), None).await.unwrap();
        assert_eq!(stored.as_deref(), Some("acc_work"));
        assert!(settled(turn("kimi-code::k3", "nope"), None).await.is_err());
        let blank = settled(turn("kimi-code::k3", "  "), None).await.unwrap();
        assert_eq!(blank, None);
    }

    #[tokio::test]
    async fn editing_a_job_keeps_a_deleted_account_until_the_provider_changes() {
        let before = turn("kimi-code::k3", "acc_gone");
        let same = settled(turn("kimi-code::k2", "acc_gone"), Some(&before)).await;
        assert_eq!(same.unwrap().as_deref(), Some("acc_gone"));
        let moved = settled(turn("zai::glm-5.3", "acc_gone"), Some(&before)).await;
        assert_eq!(moved.unwrap(), None);
    }

    #[tokio::test]
    async fn runs_are_told_the_account() {
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let record = Arc::clone(&seen);
        let service = crate::service::CronService::new(
            Arc::new(crate::store_memory::InMemoryStore::new()),
            Arc::new(|_| {}),
            Arc::new(move |request| {
                record
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push(request.account_id.clone());
                Box::pin(async { Err(Error::message("stop here")) })
            }),
        );
        service.set_account_check(check());
        let create = |payload: CronPayload| crate::types::CronJobCreate {
            id: None,
            name: "job".into(),
            schedule: crate::types::CronSchedule::Every {
                every_ms: 60_000,
                anchor_ms: None,
            },
            payload,
            session_target: Default::default(),
            delete_after_run: false,
            enabled: true,
            system: false,
            sandbox: Default::default(),
            wake_mode: Default::default(),
        };
        assert!(
            service
                .add(create(turn("kimi-code::k3", "nope")))
                .await
                .is_err()
        );
        let job = service
            .add(create(turn("kimi-code::k3", "work")))
            .await
            .unwrap();
        let _ = service.run(&job.id, true).await;
        assert_eq!(*seen.lock().unwrap_or_else(|e| e.into_inner()), vec![Some(
            "acc_work".to_string()
        )]);

        let patch = crate::types::CronJobPatch {
            payload: Some(turn("zai::glm-5.3", "acc_work")),
            ..Default::default()
        };
        let job = service.update(&job.id, patch).await.unwrap();
        assert_eq!(job.payload.model_and_account().1, None);
    }
}
