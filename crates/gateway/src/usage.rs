//! `usage.*`: token counts recorded on assistant messages, priced with the
//! model catalog.

use std::{collections::BTreeMap, sync::Arc};

use {
    antre_model_catalog::{Cost, TokenCounts},
    antre_service_traits::{ServiceResult, UsageService},
    antre_sessions::{
        ReplyUsage, metadata::SqliteSessionMetadata, store::SessionStore,
        transcript_index::reply_usage,
    },
    async_trait::async_trait,
    serde::Serialize,
    serde_json::Value,
};

use crate::state::SharedProviderRegistry;

/// Spend for one model.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsage {
    pub provider: String,
    pub model: String,
    pub turns: u64,
    pub tokens: TokenCounts,
    /// `None` when the catalog has no price for the model.
    pub cost: Option<f64>,
}

/// Spend across a set of messages.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    pub currency: &'static str,
    /// Sum of the priced turns, in `currency`.
    pub total_cost: f64,
    pub tokens: TokenCounts,
    /// Assistant turns that reported token counts.
    pub turns: u64,
    /// Turns whose model has no catalog price; not in `total_cost`.
    pub unpriced_turns: u64,
    pub models: Vec<ModelUsage>,
}

impl UsageSummary {
    fn merge(&mut self, other: Self) {
        let mut by_model: BTreeMap<(String, String), ModelUsage> = std::mem::take(&mut self.models)
            .into_iter()
            .map(|usage| ((usage.provider.clone(), usage.model.clone()), usage))
            .collect();
        for usage in other.models {
            let entry = by_model
                .entry((usage.provider.clone(), usage.model.clone()))
                .or_insert_with(|| ModelUsage {
                    provider: usage.provider.clone(),
                    model: usage.model.clone(),
                    cost: Some(0.0),
                    ..ModelUsage::default()
                });
            entry.turns += usage.turns;
            entry.tokens += usage.tokens;
            entry.cost = entry.cost.zip(usage.cost).map(|(a, b)| a + b);
        }
        self.models = by_model.into_values().collect();
        self.total_cost += other.total_cost;
        self.tokens += other.tokens;
        self.turns += other.turns;
        self.unpriced_turns += other.unpriced_turns;
    }
}

/// Sum the token counts of the assistant messages in `messages`.
pub fn summarize(messages: &[Value], price: impl Fn(&str, &str) -> Option<Cost>) -> UsageSummary {
    summarize_replies(&reply_usage(messages), price)
}

/// Price token counts already grouped by the provider and model the replies
/// name. Cost is linear in tokens, so pricing a group's sum equals summing
/// each reply's price.
pub fn summarize_replies(
    replies: &[ReplyUsage],
    price: impl Fn(&str, &str) -> Option<Cost>,
) -> UsageSummary {
    let mut by_model: BTreeMap<(String, String), ModelUsage> = BTreeMap::new();
    for reply in replies {
        let tokens = TokenCounts {
            input: reply.tokens.input_tokens,
            output: reply.tokens.output_tokens,
            cache_read: reply.tokens.cache_read_tokens,
            cache_write: reply.tokens.cache_write_tokens,
        };
        let (provider, model) = provider_and_model(reply.provider.as_deref(), &reply.model);
        let group_cost = price(&provider, &model).map(|cost| cost.usd(&tokens));
        let entry = by_model
            .entry((provider.clone(), model.clone()))
            .or_insert_with(|| ModelUsage {
                provider,
                model,
                cost: Some(0.0),
                ..ModelUsage::default()
            });
        entry.turns += reply.turns;
        entry.tokens += tokens;
        entry.cost = entry.cost.zip(group_cost).map(|(a, b)| a + b);
    }

    let mut summary = UsageSummary {
        currency: "USD",
        ..UsageSummary::default()
    };
    for usage in by_model.values() {
        summary.turns += usage.turns;
        summary.tokens += usage.tokens;
        match usage.cost {
            Some(cost) => summary.total_cost += cost,
            None => summary.unpriced_turns += usage.turns,
        }
    }
    summary.models = by_model.into_values().collect();
    summary
}

/// `provider` and the bare model id of a message. Model ids may carry the
/// provider as a `provider::` prefix and a `@reasoning-*` suffix.
fn provider_and_model(provider: Option<&str>, model: &str) -> (String, String) {
    let provider = provider
        .map(str::to_string)
        .or_else(|| {
            model
                .split_once("::")
                .map(|(provider, _)| provider.to_string())
        })
        .unwrap_or_default();
    (
        provider,
        antre_providers::model_id::raw_model_id(model).to_string(),
    )
}

fn catalog_price(provider: &str, model: &str) -> Option<Cost> {
    if provider.is_empty() || model.is_empty() {
        return None;
    }
    antre_model_catalog::global::read(|catalog| catalog.resolve(provider, model, None).spec.cost)
}

/// [`UsageService`] over the session store.
pub struct LiveUsageService {
    metadata: Arc<SqliteSessionMetadata>,
    store: Arc<SessionStore>,
    providers: SharedProviderRegistry,
}

impl LiveUsageService {
    #[must_use]
    pub fn new(
        metadata: Arc<SqliteSessionMetadata>,
        store: Arc<SessionStore>,
        providers: SharedProviderRegistry,
    ) -> Self {
        Self {
            metadata,
            store,
            providers,
        }
    }

    async fn session(&self, key: &str) -> Result<UsageSummary, String> {
        let summary = self
            .store
            .transcript_summary(key)
            .await
            .map_err(|e| e.to_string())?;
        Ok(summarize_replies(&summary.replies, catalog_price))
    }

    async fn all_sessions(&self) -> (UsageSummary, usize) {
        let sessions = self.metadata.list().await;
        let mut total = UsageSummary {
            currency: "USD",
            ..UsageSummary::default()
        };
        for entry in &sessions {
            match self.session(&entry.key).await {
                Ok(summary) => total.merge(summary),
                Err(error) => {
                    tracing::debug!(session = %entry.key, %error, "usage: skipping unreadable session");
                },
            }
        }
        (total, sessions.len())
    }
}

fn with_fields(summary: &UsageSummary, extra: Value) -> ServiceResult {
    let mut value = serde_json::to_value(summary).map_err(|e| e.to_string())?;
    if let (Some(object), Value::Object(extra)) = (value.as_object_mut(), extra) {
        object.extend(extra);
    }
    Ok(value)
}

#[async_trait]
impl UsageService for LiveUsageService {
    #[tracing::instrument(skip(self))]
    async fn status(&self) -> ServiceResult {
        let (total, sessions) = self.all_sessions().await;
        with_fields(
            &total,
            serde_json::json!({ "requests": total.turns, "sessions": sessions }),
        )
    }

    #[tracing::instrument(skip(self, params))]
    async fn cost(&self, params: Value) -> ServiceResult {
        let summary = match params.get("sessionKey").and_then(Value::as_str) {
            Some(key) => self.session(key).await?,
            None => self.all_sessions().await.0,
        };
        let limits = antre_chat::plan_limits::current_with_accounts(&*self.providers.read().await);
        with_fields(
            &summary,
            serde_json::json!({
                "cost": summary.total_cost,
                "limits": limits,
            }),
        )
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn price(provider: &str, model: &str) -> Option<Cost> {
        (provider == "anthropic" && model == "claude-test").then_some(Cost {
            input: 3.0,
            output: 15.0,
            cache_read: Some(0.3),
            cache_write: Some(3.75),
        })
    }

    #[test]
    fn assistant_turns_are_priced_per_model() {
        let messages = vec![
            serde_json::json!({"role": "user", "content": "hi", "inputTokens": 99}),
            serde_json::json!({"role": "assistant", "model": "anthropic::claude-test@reasoning-high", "inputTokens": 1_000_000, "outputTokens": 1_000_000}),
            serde_json::json!({"role": "assistant", "provider": "anthropic", "model": "claude-test", "cacheReadTokens": 1_000_000}),
            serde_json::json!({"role": "assistant", "provider": "local", "model": "llama", "inputTokens": 10}),
            serde_json::json!({"role": "assistant", "provider": "anthropic", "model": "claude-test"}),
        ];
        let summary = summarize(&messages, price);
        assert_eq!(summary.turns, 3);
        assert_eq!(summary.unpriced_turns, 1);
        assert!(
            (summary.total_cost - 18.3).abs() < 1e-9,
            "{}",
            summary.total_cost
        );
        assert_eq!(summary.tokens.input, 1_000_010);
        let claude = summary
            .models
            .iter()
            .find(|usage| usage.model == "claude-test")
            .unwrap();
        assert_eq!(claude.provider, "anthropic");
        assert_eq!(claude.turns, 2);
        let llama = summary
            .models
            .iter()
            .find(|usage| usage.model == "llama")
            .unwrap();
        assert_eq!(llama.cost, None);
    }

    #[test]
    fn summaries_merge_by_model() {
        let one = summarize(
            &[
                serde_json::json!({"role": "assistant", "provider": "anthropic", "model": "claude-test", "outputTokens": 1_000_000}),
            ],
            price,
        );
        let mut total = one.clone();
        total.merge(one);
        total.merge(summarize(
            &[serde_json::json!({"role": "assistant", "provider": "x", "model": "y", "outputTokens": 5})],
            price,
        ));
        assert_eq!(total.turns, 3);
        assert_eq!(total.unpriced_turns, 1);
        assert!((total.total_cost - 30.0).abs() < 1e-9);
        assert_eq!(total.models.len(), 2);
        assert_eq!(total.models[0].turns, 2);
    }

    #[tokio::test]
    async fn service_reads_sessions_from_the_store() {
        let tmp = tempfile::tempdir().unwrap();
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_projects::run_migrations(&pool).await.unwrap();
        SqliteSessionMetadata::init(&pool).await.unwrap();
        let metadata = Arc::new(SqliteSessionMetadata::new(pool));
        let store = Arc::new(SessionStore::new(tmp.path().to_path_buf()));
        metadata.upsert("main", None).await.unwrap();
        store
            .append("main", &serde_json::json!({"role": "assistant", "provider": "x", "model": "y", "inputTokens": 7}))
            .await
            .unwrap();
        let service =
            LiveUsageService::new(metadata, store, crate::state::empty_provider_registry());
        let status = service.status().await.unwrap();
        assert_eq!(status["requests"], 1);
        assert_eq!(status["sessions"], 1);
        assert_eq!(status["tokens"]["input"], 7);
        let cost = service
            .cost(serde_json::json!({"sessionKey": "main"}))
            .await
            .unwrap();
        assert_eq!(cost["cost"], 0.0);
        assert_eq!(cost["unpricedTurns"], 1);
    }
}
