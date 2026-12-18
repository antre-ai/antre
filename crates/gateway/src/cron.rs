//! Live cron service implementation wiring the cron crate into gateway services.

use std::sync::Arc;

use {async_trait::async_trait, serde_json::Value, tracing::error};

use antre_cron::{
    service::CronService,
    types::{CronJob, CronJobCreate, CronJobPatch},
};

use crate::{
    account_choice,
    services::{CronService as CronServiceTrait, ServiceError, ServiceResult},
    state::SharedProviderRegistry,
};

/// Gateway-facing cron service backed by the real [`antre_cron::service::CronService`].
pub struct LiveCronService {
    inner: Arc<CronService>,
    providers: Option<SharedProviderRegistry>,
}

impl LiveCronService {
    pub fn new(inner: Arc<CronService>) -> Self {
        Self {
            inner,
            providers: None,
        }
    }

    /// Check the accounts of jobs with `providers`, and name deleted ones.
    #[must_use]
    pub fn with_providers(mut self, providers: SharedProviderRegistry) -> Self {
        let registry = Arc::clone(&providers);
        self.inner
            .set_account_check(Arc::new(move |model, account| {
                let registry = Arc::clone(&registry);
                Box::pin(async move {
                    let registry = registry.read().await;
                    antre_tools::model_account::check(&registry, model.as_deref(), &account)
                        .map(|account| account.id)
                        .map_err(|error| antre_cron::Error::message(error.to_string()))
                })
            }));
        self.providers = Some(providers);
        self
    }

    /// `job` as JSON, with `accountRemovedLabel` when its account was deleted.
    async fn job_json(&self, job: CronJob) -> ServiceResult {
        let mut value = serde_json::to_value(&job)?;
        if let Some(providers) = &self.providers {
            let (model, account) = job.payload.model_and_account();
            let label = account_choice::removed_label(providers, model, account).await;
            if let (Some(label), Some(fields)) = (label, value.as_object_mut()) {
                fields.insert("accountRemovedLabel".into(), label.into());
            }
        }
        Ok(value)
    }

    pub fn inner(&self) -> &Arc<CronService> {
        &self.inner
    }
}

#[async_trait]
impl CronServiceTrait for LiveCronService {
    async fn list(&self) -> ServiceResult {
        let mut jobs = Vec::new();
        for job in self.inner.list().await {
            jobs.push(self.job_json(job).await?);
        }
        Ok(Value::Array(jobs))
    }

    async fn status(&self) -> ServiceResult {
        let status = self.inner.status().await;
        Ok(serde_json::to_value(status)?)
    }

    async fn add(&self, params: Value) -> ServiceResult {
        let create: CronJobCreate = serde_json::from_value(params)
            .map_err(|e| ServiceError::message(format!("invalid job spec: {e}")))?;
        let job = self.inner.add(create).await.map_err(|e| {
            error!(error = %e, "cron add failed");
            ServiceError::message(e)
        })?;
        self.job_json(job).await
    }

    async fn update(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'id'".to_string())?;
        let patch: CronJobPatch = serde_json::from_value(
            params
                .get("patch")
                .cloned()
                .unwrap_or(Value::Object(Default::default())),
        )
        .map_err(|e| ServiceError::message(format!("invalid patch: {e}")))?;
        let job = self
            .inner
            .update(id, patch)
            .await
            .map_err(ServiceError::message)?;
        self.job_json(job).await
    }

    async fn remove(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'id'".to_string())?;
        self.inner.remove(id).await.map_err(ServiceError::message)?;
        Ok(serde_json::json!({ "removed": id }))
    }

    async fn run(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'id'".to_string())?;
        let force = params
            .get("force")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let run = self
            .inner
            .run(id, force)
            .await
            .map_err(ServiceError::message)?;
        let ok = run.status == antre_cron::types::RunStatus::Ok;
        Ok(serde_json::json!({ "ran": id, "ok": ok, "run": run }))
    }

    async fn runs(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "missing 'id'".to_string())?;
        let limit = params.get("limit").and_then(|v| v.as_u64()).unwrap_or(20) as usize;
        let runs = self
            .inner
            .runs(id, limit)
            .await
            .map_err(ServiceError::message)?;
        Ok(serde_json::to_value(runs)?)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {
        super::*,
        crate::account_choice::test_support::{MODEL, OTHER_MODEL, registry},
        antre_cron::store_memory::InMemoryStore,
        serde_json::json,
    };

    fn job(model: &str, account: &str) -> Value {
        json!({
            "name": "digest",
            "schedule": { "kind": "every", "every_ms": 3_600_000 },
            "payload": {
                "kind": "agentTurn", "message": "hi", "model": model, "accountId": account,
            },
            "sessionTarget": "isolated",
        })
    }

    fn service(store: Arc<InMemoryStore>) -> LiveCronService {
        let inner = CronService::new(
            store,
            Arc::new(|_| {}),
            Arc::new(|_| Box::pin(async { Err(antre_cron::Error::message("not run")) })),
        );
        LiveCronService::new(inner)
    }

    #[tokio::test]
    async fn jobs_store_the_account_id_and_refuse_an_unknown_one() {
        let cron = service(Arc::new(InMemoryStore::new())).with_providers(registry());
        let added = cron.add(job(MODEL, "work")).await.unwrap();
        assert_eq!(added["payload"]["accountId"], "acc_work");
        assert!(added.get("accountRemovedLabel").is_none());
        assert!(cron.add(job(MODEL, "nope")).await.is_err());
        assert!(cron.add(job(OTHER_MODEL, "work")).await.is_err());
    }

    #[tokio::test]
    async fn a_job_says_its_account_was_deleted() {
        let store = Arc::new(InMemoryStore::new());
        // Saved while the account still existed.
        service(Arc::clone(&store))
            .add(job(MODEL, "acc_old"))
            .await
            .unwrap();
        let cron = service(store);
        cron.inner.start().await.unwrap();
        let cron = cron.with_providers(registry());
        let jobs = cron.list().await.unwrap();
        assert_eq!(jobs[0]["accountRemovedLabel"], "Old");
        cron.inner.stop().await;
    }
}
