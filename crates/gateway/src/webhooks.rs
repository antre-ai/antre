//! Live webhooks service implementation wiring the webhooks crate into gateway services.

use std::sync::Arc;

use {async_trait::async_trait, base64::Engine as _, serde_json::Value, tracing::error};

#[cfg(feature = "vault")]
use {
    antre_secret_store::{
        decrypt_secret_fields, encrypt_secret_fields, has_encrypted_secret_fields,
        has_plaintext_secret_fields,
    },
    antre_vault::VaultStatus,
};

use antre_webhooks::{
    auth::{check_config, sign, verify},
    profiles::ProfileRegistry,
    store::{DeliveryUpdate, NewDelivery, NewResponseAction, WebhookStore},
    types::{
        AuthMode, DeliveryStatus, Webhook, WebhookCreate, WebhookPatch, WebhookResponseAction,
    },
};

use antre_common::model_provider::leaves_provider;

use crate::{
    account_choice,
    services::{ServiceError, ServiceResult, WebhooksService as WebhooksServiceTrait},
    state::{GatewayState, SharedProviderRegistry},
};

const WEBHOOK_SECRET_AAD_SCOPE: &str = "webhook:config";

fn auth_secret_fields(mode: &AuthMode) -> &'static [&'static str] {
    match mode {
        AuthMode::None => &[],
        AuthMode::StaticHeader => &["value"],
        AuthMode::Bearer | AuthMode::GitlabToken => &["token"],
        AuthMode::GithubHmacSha256
        | AuthMode::StripeWebhookSignature
        | AuthMode::LinearWebhookSignature
        | AuthMode::PagerdutyV2Signature
        | AuthMode::SentryWebhookSignature => &["secret"],
    }
}

fn source_secret_fields(_source_profile: &str) -> &'static [&'static str] {
    &[
        "access_token",
        "api_key",
        "api_token",
        "bearer_token",
        "client_secret",
        "secret",
        "signing_secret",
        "token",
        "webhook_secret",
    ]
}

#[cfg(feature = "vault")]
fn secret_store_error(
    context: &'static str,
    source: antre_secret_store::Error,
) -> antre_webhooks::Error {
    antre_webhooks::Error::external(context, source)
}

#[cfg(feature = "vault")]
async fn encrypt_secret_config(
    config: &mut Option<Value>,
    secret_fields: &[&str],
    vault: Option<&Arc<antre_vault::Vault>>,
) -> antre_webhooks::Result<()> {
    if secret_fields.is_empty() {
        return Ok(());
    }

    let Some(config) = config.as_mut() else {
        return Ok(());
    };

    if !crate::vault_lifecycle::is_vault_encryption_runtime_enabled() {
        return Ok(());
    }

    let Some(vault) = vault else {
        return Ok(());
    };

    if vault.is_unsealed().await {
        encrypt_secret_fields(
            config,
            secret_fields,
            WEBHOOK_SECRET_AAD_SCOPE,
            vault.as_ref(),
        )
        .await
        .map_err(|error| secret_store_error("encrypt webhook secrets", error))?;
        return Ok(());
    }

    let status = vault
        .status()
        .await
        .map_err(|error| antre_webhooks::Error::external("check vault status", error))?;
    if matches!(status, VaultStatus::Uninitialized) {
        return Ok(());
    }

    let has_plaintext = has_plaintext_secret_fields(config, secret_fields)
        .map_err(|error| secret_store_error("inspect plaintext webhook secrets", error))?;
    if has_plaintext {
        return Err(antre_webhooks::Error::message(
            "the vault is locked, so the secrets of the webhook cannot be saved: unlock it in Settings › Encryption",
        ));
    }

    Ok(())
}

#[cfg(feature = "vault")]
pub async fn decrypt_webhook_secrets(
    webhook: &mut Webhook,
    vault: Option<&Arc<antre_vault::Vault>>,
) -> anyhow::Result<()> {
    decrypt_secret_config(
        &mut webhook.auth_config,
        auth_secret_fields(&webhook.auth_mode),
        vault,
    )
    .await?;
    decrypt_secret_config(
        &mut webhook.source_config,
        source_secret_fields(&webhook.source_profile),
        vault,
    )
    .await?;
    Ok(())
}

#[cfg(feature = "vault")]
async fn decrypt_secret_config(
    config: &mut Option<Value>,
    fields: &[&str],
    vault: Option<&Arc<antre_vault::Vault>>,
) -> anyhow::Result<()> {
    if fields.is_empty() {
        return Ok(());
    }

    let Some(config) = config.as_mut() else {
        return Ok(());
    };

    let has_encrypted = has_encrypted_secret_fields(config, fields)?;
    if !has_encrypted {
        return Ok(());
    }

    let Some(vault) = vault else {
        anyhow::bail!("encrypted webhook secrets require the vault");
    };

    if !vault.is_unsealed().await {
        anyhow::bail!(
            "the vault is locked, so the secrets of the webhook cannot be read: unlock it in Settings › Encryption"
        );
    }

    decrypt_secret_fields(config, fields, WEBHOOK_SECRET_AAD_SCOPE, vault.as_ref()).await?;
    Ok(())
}

/// Vault-aware wrapper that encrypts secret-bearing webhook configs before persistence.
#[cfg(feature = "vault")]
pub struct VaultWebhookStore {
    inner: Arc<dyn WebhookStore>,
    vault: Option<Arc<antre_vault::Vault>>,
}

#[cfg(feature = "vault")]
impl VaultWebhookStore {
    pub fn new(inner: Arc<dyn WebhookStore>, vault: Option<Arc<antre_vault::Vault>>) -> Self {
        Self { inner, vault }
    }
}

#[cfg(feature = "vault")]
#[async_trait]
impl WebhookStore for VaultWebhookStore {
    async fn list_webhooks(&self) -> antre_webhooks::Result<Vec<Webhook>> {
        self.inner.list_webhooks().await
    }

    async fn get_webhook(&self, id: i64) -> antre_webhooks::Result<Webhook> {
        self.inner.get_webhook(id).await
    }

    async fn get_webhook_by_public_id(&self, public_id: &str) -> antre_webhooks::Result<Webhook> {
        self.inner.get_webhook_by_public_id(public_id).await
    }

    async fn create_webhook(&self, mut create: WebhookCreate) -> antre_webhooks::Result<Webhook> {
        encrypt_secret_config(
            &mut create.auth_config,
            auth_secret_fields(&create.auth_mode),
            self.vault.as_ref(),
        )
        .await?;
        encrypt_secret_config(
            &mut create.source_config,
            source_secret_fields(&create.source_profile),
            self.vault.as_ref(),
        )
        .await?;
        self.inner.create_webhook(create).await
    }

    async fn update_webhook(
        &self,
        id: i64,
        mut patch: WebhookPatch,
    ) -> antre_webhooks::Result<Webhook> {
        let existing = self.inner.get_webhook(id).await?;
        let auth_mode = patch
            .auth_mode
            .clone()
            .unwrap_or_else(|| existing.auth_mode.clone());

        if let Some(config) = patch.auth_config.as_mut() {
            encrypt_secret_config(config, auth_secret_fields(&auth_mode), self.vault.as_ref())
                .await?;
        }
        if let Some(config) = patch.source_config.as_mut() {
            encrypt_secret_config(
                config,
                source_secret_fields(&existing.source_profile),
                self.vault.as_ref(),
            )
            .await?;
        }

        self.inner.update_webhook(id, patch).await
    }

    async fn delete_webhook(&self, id: i64) -> antre_webhooks::Result<()> {
        self.inner.delete_webhook(id).await
    }

    async fn increment_delivery_count(
        &self,
        id: i64,
        received_at: &str,
    ) -> antre_webhooks::Result<()> {
        self.inner.increment_delivery_count(id, received_at).await
    }

    async fn insert_delivery(&self, delivery: &NewDelivery) -> antre_webhooks::Result<i64> {
        self.inner.insert_delivery(delivery).await
    }

    async fn update_delivery_status(
        &self,
        id: i64,
        status: DeliveryStatus,
        update: DeliveryUpdate,
    ) -> antre_webhooks::Result<()> {
        self.inner.update_delivery_status(id, status, update).await
    }

    async fn get_delivery(
        &self,
        id: i64,
    ) -> antre_webhooks::Result<antre_webhooks::types::WebhookDelivery> {
        self.inner.get_delivery(id).await
    }

    async fn list_deliveries(
        &self,
        webhook_id: i64,
        limit: usize,
        offset: usize,
    ) -> antre_webhooks::Result<Vec<antre_webhooks::types::WebhookDelivery>> {
        self.inner.list_deliveries(webhook_id, limit, offset).await
    }

    async fn get_delivery_body(&self, delivery_id: i64) -> antre_webhooks::Result<Option<Vec<u8>>> {
        self.inner.get_delivery_body(delivery_id).await
    }

    async fn find_by_delivery_key(
        &self,
        webhook_id: i64,
        key: &str,
    ) -> antre_webhooks::Result<Option<i64>> {
        self.inner.find_by_delivery_key(webhook_id, key).await
    }

    async fn list_unprocessed_deliveries(&self) -> antre_webhooks::Result<Vec<i64>> {
        self.inner.list_unprocessed_deliveries().await
    }

    async fn insert_response_action(
        &self,
        action: &NewResponseAction,
    ) -> antre_webhooks::Result<i64> {
        self.inner.insert_response_action(action).await
    }

    async fn list_response_actions(
        &self,
        delivery_id: i64,
    ) -> antre_webhooks::Result<Vec<WebhookResponseAction>> {
        self.inner.list_response_actions(delivery_id).await
    }

    async fn prune_deliveries_before(&self, before: &str) -> antre_webhooks::Result<u64> {
        self.inner.prune_deliveries_before(before).await
    }
}

/// Send webhook `params.id` a signed test event, which takes the same way as a
/// real one once it is accepted: a page cannot sign it without the secret.
pub async fn send_test(state: &GatewayState, params: &Value) -> ServiceResult {
    let id = params
        .get("id")
        .and_then(Value::as_i64)
        .ok_or_else(|| ServiceError::message("missing 'id'"))?;
    let (Some(store), Some(queue)) = (state.webhook_store.get(), state.webhook_worker_tx.get())
    else {
        return Err(ServiceError::message("webhooks not configured"));
    };
    let webhook = store.get_webhook(id).await.map_err(ServiceError::message)?;
    if !webhook.enabled {
        return Err(ServiceError::message(
            "the webhook is off: turn it on, then send the test again",
        ));
    }
    #[cfg(feature = "vault")]
    let webhook = {
        let mut webhook = webhook;
        decrypt_webhook_secrets(&mut webhook, state.vault.as_ref())
            .await
            .map_err(ServiceError::message)?;
        webhook
    };
    let delivery = test_delivery(&webhook).map_err(ServiceError::message)?;
    let delivery_id = store
        .insert_delivery(&delivery)
        .await
        .map_err(ServiceError::message)?;
    store
        .increment_delivery_count(webhook.id, &delivery.received_at)
        .await
        .map_err(ServiceError::message)?;
    queue
        .send(delivery_id)
        .await
        .map_err(ServiceError::message)?;
    Ok(serde_json::json!({ "deliveryId": delivery_id }))
}

/// A test event that `webhook`, with its secrets in clear, has accepted.
fn test_delivery(webhook: &Webhook) -> antre_webhooks::Result<NewDelivery> {
    let received_at = time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .map_err(|error| antre_webhooks::Error::external("write the time of the test", error))?;
    let body =
        serde_json::to_vec(&serde_json::json!({ "event": "test", "timestamp": received_at }))?;
    let config = webhook.auth_config.as_ref();
    let headers = sign(&webhook.auth_mode, config, &body)?;
    verify(&webhook.auth_mode, config, &headers, &body)?;
    Ok(NewDelivery {
        webhook_id: webhook.id,
        received_at,
        status: DeliveryStatus::Queued,
        event_type: Some("test".into()),
        entity_key: None,
        delivery_key: None,
        http_method: Some("POST".into()),
        content_type: Some("application/json".into()),
        remote_ip: None,
        headers_json: None,
        body_size: body.len(),
        body_blob: Some(body),
        rejection_reason: None,
    })
}

/// Gateway-facing webhooks service backed by the real store.
pub struct LiveWebhooksService {
    store: Arc<dyn WebhookStore>,
    profiles: ProfileRegistry,
    providers: Option<SharedProviderRegistry>,
}

impl LiveWebhooksService {
    pub fn new(store: Arc<dyn WebhookStore>) -> Self {
        Self {
            store,
            profiles: ProfileRegistry::new(),
            providers: None,
        }
    }

    /// Check the accounts of webhooks with `providers`, and name deleted ones.
    #[must_use]
    pub fn with_providers(mut self, providers: SharedProviderRegistry) -> Self {
        self.providers = Some(providers);
        self
    }

    /// `webhook` as JSON without its secrets, with `accountRemovedLabel` when
    /// its account was deleted.
    async fn webhook_json(&self, webhook: Webhook) -> ServiceResult {
        let webhook = webhook.redacted();
        let mut value = serde_json::to_value(&webhook)?;
        if let Some(providers) = &self.providers {
            let label = account_choice::removed_label(
                providers,
                webhook.model.as_deref(),
                webhook.account_id.as_deref(),
            )
            .await;
            if let (Some(label), Some(fields)) = (label, value.as_object_mut()) {
                fields.insert("accountRemovedLabel".into(), label.into());
            }
        }
        Ok(value)
    }

    /// Make the account `patch` names the id to store. Naming the one
    /// `webhook` already has is no change, even when it was deleted.
    async fn settle_patch(&self, webhook: &Webhook, patch: &mut WebhookPatch) -> ServiceResult<()> {
        let Some(providers) = &self.providers else {
            return Ok(());
        };
        let model = match &patch.model {
            Some(model) => model.as_deref(),
            None => webhook.model.as_deref(),
        };
        let moved = leaves_provider(webhook.model.as_deref(), model);
        if patch.account_id == Some(webhook.account_id.clone()) && !moved {
            return Ok(());
        }
        if let Some(account) = &patch.account_id {
            let account = account_choice::id_to_store(providers, model, account.as_deref())
                .await
                .map_err(ServiceError::message)?;
            patch.account_id = Some(account);
        }
        Ok(())
    }

    pub fn store(&self) -> &Arc<dyn WebhookStore> {
        &self.store
    }
}

#[async_trait]
impl WebhooksServiceTrait for LiveWebhooksService {
    async fn list(&self) -> ServiceResult {
        let webhooks = self.store.list_webhooks().await.map_err(|e| {
            error!(error = %e, "webhooks list failed");
            ServiceError::message(e)
        })?;
        let mut listed = Vec::with_capacity(webhooks.len());
        for webhook in webhooks {
            listed.push(self.webhook_json(webhook).await?);
        }
        Ok(Value::Array(listed))
    }

    async fn get(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| ServiceError::message("missing 'id'"))?;
        let webhook = self.store.get_webhook(id).await.map_err(|e| {
            error!(error = %e, "webhooks get failed");
            ServiceError::message(e)
        })?;
        self.webhook_json(webhook).await
    }

    async fn create(&self, params: Value) -> ServiceResult {
        let mut create: WebhookCreate = serde_json::from_value(params)
            .map_err(|e| ServiceError::message(format!("invalid webhook spec: {e}")))?;
        check_config(&create.auth_mode, create.auth_config.as_ref())
            .map_err(ServiceError::message)?;
        if let Some(providers) = &self.providers {
            create.account_id = account_choice::id_to_store(
                providers,
                create.model.as_deref(),
                create.account_id.as_deref(),
            )
            .await
            .map_err(ServiceError::message)?;
        }
        let webhook = self.store.create_webhook(create).await.map_err(|e| {
            error!(error = %e, "webhooks create failed");
            ServiceError::message(e)
        })?;
        self.webhook_json(webhook).await
    }

    async fn update(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| ServiceError::message("missing 'id'"))?;
        let mut patch: WebhookPatch = serde_json::from_value(
            params
                .get("patch")
                .cloned()
                .unwrap_or(Value::Object(Default::default())),
        )
        .map_err(|e| ServiceError::message(format!("invalid patch: {e}")))?;
        let before = self
            .store
            .get_webhook(id)
            .await
            .map_err(ServiceError::message)?;
        // A webhook without its secret can still be renamed or turned off.
        if patch.auth_mode.is_some() || patch.auth_config.is_some() {
            check_config(
                patch.auth_mode.as_ref().unwrap_or(&before.auth_mode),
                match &patch.auth_config {
                    Some(config) => config.as_ref(),
                    None => before.auth_config.as_ref(),
                },
            )
            .map_err(ServiceError::message)?;
        }
        self.settle_patch(&before, &mut patch).await?;
        let webhook = self.store.update_webhook(id, patch).await.map_err(|e| {
            error!(error = %e, "webhooks update failed");
            ServiceError::message(e)
        })?;
        self.webhook_json(webhook).await
    }

    async fn delete(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| ServiceError::message("missing 'id'"))?;
        self.store.delete_webhook(id).await.map_err(|e| {
            error!(error = %e, "webhooks delete failed");
            ServiceError::message(e)
        })?;
        Ok(serde_json::json!({ "deleted": id }))
    }

    async fn deliveries(&self, params: Value) -> ServiceResult {
        let webhook_id = params
            .get("webhookId")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| ServiceError::message("missing 'webhookId'"))?;
        let limit = params.get("limit").and_then(|v| v.as_u64()).unwrap_or(50) as usize;
        let offset = params.get("offset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let deliveries = self
            .store
            .list_deliveries(webhook_id, limit, offset)
            .await
            .map_err(|e| {
                error!(error = %e, "webhooks deliveries list failed");
                ServiceError::message(e)
            })?;
        Ok(serde_json::to_value(deliveries)?)
    }

    async fn delivery_get(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| ServiceError::message("missing 'id'"))?;
        let delivery = self.store.get_delivery(id).await.map_err(|e| {
            error!(error = %e, "webhooks delivery get failed");
            ServiceError::message(e)
        })?;
        Ok(serde_json::to_value(delivery)?)
    }

    async fn delivery_payload(&self, params: Value) -> ServiceResult {
        let id = params
            .get("id")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| ServiceError::message("missing 'id'"))?;
        let body = self.store.get_delivery_body(id).await.map_err(|e| {
            error!(error = %e, "webhooks delivery payload failed");
            ServiceError::message(e)
        })?;
        match body {
            Some(bytes) => {
                // Try to parse as JSON for pretty display
                if let Ok(json) = serde_json::from_slice::<Value>(&bytes) {
                    Ok(json)
                } else {
                    Ok(serde_json::json!({
                        "raw": base64::engine::general_purpose::STANDARD.encode(&bytes),
                        "size": bytes.len(),
                    }))
                }
            },
            None => Ok(serde_json::json!(null)),
        }
    }

    async fn delivery_actions(&self, params: Value) -> ServiceResult {
        let delivery_id = params
            .get("deliveryId")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| ServiceError::message("missing 'deliveryId'"))?;
        let actions = self
            .store
            .list_response_actions(delivery_id)
            .await
            .map_err(|e| {
                error!(error = %e, "webhooks delivery actions failed");
                ServiceError::message(e)
            })?;
        Ok(serde_json::to_value(actions)?)
    }

    async fn profiles(&self) -> ServiceResult {
        let profiles = self.profiles.list();
        Ok(serde_json::to_value(profiles)?)
    }
}

#[cfg(all(test, feature = "vault"))]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use sqlx::SqlitePool;

    use super::*;

    async fn test_vault(pool: SqlitePool) -> Arc<antre_vault::Vault> {
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS vault_metadata (
                id                   INTEGER PRIMARY KEY CHECK (id = 1),
                version              INTEGER NOT NULL DEFAULT 1,
                kdf_salt             TEXT NOT NULL,
                kdf_params           TEXT NOT NULL,
                wrapped_dek          TEXT NOT NULL,
                recovery_wrapped_dek TEXT,
                recovery_key_hash    TEXT,
                created_at           TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
            )",
        )
        .execute(&pool)
        .await
        .unwrap();

        let vault = Arc::new(antre_vault::Vault::new(pool).await.unwrap());
        vault.initialize("test-password").await.unwrap();
        vault
    }

    async fn make_store() -> (
        Arc<dyn WebhookStore>,
        Arc<antre_webhooks::store::SqliteWebhookStore>,
        Arc<antre_vault::Vault>,
    ) {
        crate::vault_lifecycle::set_vault_encryption_runtime_enabled(true);
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_webhooks::run_migrations(&pool).await.unwrap();
        let raw = Arc::new(antre_webhooks::store::SqliteWebhookStore::with_pool(
            pool.clone(),
        ));
        let vault = test_vault(pool).await;
        let wrapped: Arc<dyn WebhookStore> =
            Arc::new(VaultWebhookStore::new(raw.clone(), Some(vault.clone())));
        (wrapped, raw, vault)
    }

    #[tokio::test]
    #[serial_test::serial(vault_runtime)]
    async fn vault_store_encrypts_webhook_secret_configs() {
        let (store, raw, vault) = make_store().await;

        let webhook = store
            .create_webhook(WebhookCreate {
                name: "hook".into(),
                description: None,
                agent_id: None,
                model: None,
                account_id: None,
                system_prompt_suffix: None,
                tool_policy: Some(antre_webhooks::types::ToolPolicy {
                    allow: vec!["web_fetch".into()],
                    deny: vec!["exec".into()],
                }),
                auth_mode: AuthMode::GithubHmacSha256,
                auth_config: Some(serde_json::json!({ "secret": "super-secret-value" })),
                source_profile: "github".into(),
                source_config: Some(serde_json::json!({ "api_token": "ghp_secret" })),
                event_filter: Default::default(),
                session_mode: antre_webhooks::types::SessionMode::PerDelivery,
                named_session_key: None,
                allowed_cidrs: Vec::new(),
                max_body_bytes: 1024,
                rate_limit_per_minute: 60,
                deliver_only: false,
                prompt_template: None,
                deliver_to: None,
                deliver_extra: None,
            })
            .await
            .unwrap();

        let raw_webhook = raw.get_webhook(webhook.id).await.unwrap();
        assert_eq!(raw_webhook.tool_policy.clone().unwrap().deny, vec!["exec"]);
        assert_ne!(
            raw_webhook.auth_config,
            Some(serde_json::json!({ "secret": "super-secret-value" }))
        );
        assert_ne!(
            raw_webhook.source_config,
            Some(serde_json::json!({ "api_token": "ghp_secret" }))
        );

        let mut runtime_webhook = raw_webhook.clone();
        decrypt_webhook_secrets(&mut runtime_webhook, Some(&vault))
            .await
            .unwrap();
        assert_eq!(
            runtime_webhook.auth_config,
            Some(serde_json::json!({ "secret": "super-secret-value" }))
        );
        assert_eq!(
            runtime_webhook.source_config,
            Some(serde_json::json!({ "api_token": "ghp_secret" }))
        );
    }

    #[tokio::test]
    async fn a_webhook_without_its_secret_is_refused_but_can_be_turned_off() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_webhooks::run_migrations(&pool).await.unwrap();
        let store = Arc::new(antre_webhooks::store::SqliteWebhookStore::with_pool(pool));
        let webhooks = LiveWebhooksService::new(store.clone());
        let hook = |auth: Value| {
            let mut hook = serde_json::json!({ "name": "hook", "sourceProfile": "generic" });
            for (key, value) in auth.as_object().unwrap() {
                hook[key] = value.clone();
            }
            hook
        };
        let signed = serde_json::json!({ "authMode": "github_hmac_sha256" });
        let refused = webhooks.create(hook(signed)).await.unwrap_err();
        assert!(refused.to_string().contains("`secret`"), "{refused}");

        let open = hook(serde_json::json!({ "authMode": "none" }));
        let id = webhooks.create(open).await.unwrap()["id"].as_i64().unwrap();
        let update = async |patch: Value| {
            webhooks
                .update(serde_json::json!({ "id": id, "patch": patch }))
                .await
        };
        assert!(
            update(serde_json::json!({ "authMode": "bearer" }))
                .await
                .is_err()
        );
        update(serde_json::json!({ "authMode": "bearer", "authConfig": { "token": "t" } }))
            .await
            .unwrap();
        // Another mode reads another key.
        assert!(
            update(serde_json::json!({ "authMode": "linear_webhook_signature" }))
                .await
                .is_err()
        );
        assert!(
            update(serde_json::json!({ "authConfig": {} }))
                .await
                .is_err()
        );
        let mode_kept = update(serde_json::json!({ "authMode": "bearer", "enabled": false }))
            .await
            .unwrap();
        assert_eq!(mode_kept["enabled"], false);

        let webhook = store.get_webhook(id).await.unwrap();
        let delivery = test_delivery(&webhook).unwrap();
        assert_eq!(delivery.event_type.as_deref(), Some("test"));
        let body: Value = serde_json::from_slice(&delivery.body_blob.unwrap()).unwrap();
        assert_eq!(body["event"], "test");
    }

    #[tokio::test]
    async fn the_account_of_a_webhook_is_checked_and_its_deletion_told() {
        use crate::account_choice::test_support::{MODEL, OTHER_MODEL, registry};

        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        antre_webhooks::run_migrations(&pool).await.unwrap();
        sqlx::raw_sql(
            "INSERT INTO providers (id, kind, origin, created_at, updated_at)
             VALUES ('deepseek', 'builtin', 'builtin', 1, 1);
             INSERT INTO provider_accounts
                 (id, provider_id, slug, credential, origin, position, created_at, updated_at)
             VALUES ('acc_home', 'deepseek', 'home', 'none', 'ui', 0, 1, 1),
                    ('acc_old', 'deepseek', 'old', 'none', 'ui', 1, 1, 1);",
        )
        .execute(&pool)
        .await
        .unwrap();
        let store = antre_webhooks::store::SqliteWebhookStore::with_pool(pool.clone());
        let webhooks = LiveWebhooksService::new(Arc::new(store)).with_providers(registry());
        let hook = |account: &str| {
            serde_json::json!({
                "name": "hook", "model": MODEL, "accountId": account,
                "authMode": "none", "sourceProfile": "generic",
            })
        };
        assert!(webhooks.create(hook("nope")).await.is_err());
        let created = webhooks.create(hook("home")).await.unwrap();
        assert_eq!(created["accountId"], "acc_home");
        assert!(created.get("accountRemovedLabel").is_none());

        let id = created["id"].as_i64().unwrap();
        sqlx::query("UPDATE webhooks SET account_id = 'acc_old' WHERE id = ?")
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
        let listed = webhooks.list().await.unwrap();
        assert_eq!(listed[0]["accountRemovedLabel"], "Old");
        let update = async |patch: Value| {
            webhooks
                .update(serde_json::json!({ "id": id, "patch": patch }))
                .await
        };
        // The form sends the deleted account back when nobody touched it.
        let same = update(serde_json::json!({ "name": "renamed", "accountId": "acc_old" }))
            .await
            .unwrap();
        assert_eq!(same["accountId"], "acc_old");
        let moved = update(serde_json::json!({ "model": OTHER_MODEL }))
            .await
            .unwrap();
        assert_eq!(moved["accountId"], Value::Null);
    }

    #[tokio::test]
    #[serial_test::serial(vault_runtime)]
    async fn sealed_vault_rejects_plaintext_secret_updates() {
        let (store, _raw, vault) = make_store().await;
        let webhook = store
            .create_webhook(WebhookCreate {
                name: "hook".into(),
                description: None,
                agent_id: None,
                model: None,
                account_id: None,
                system_prompt_suffix: None,
                tool_policy: None,
                auth_mode: AuthMode::Bearer,
                auth_config: Some(serde_json::json!({ "token": "initial" })),
                source_profile: "generic".into(),
                source_config: None,
                event_filter: Default::default(),
                session_mode: antre_webhooks::types::SessionMode::PerDelivery,
                named_session_key: None,
                allowed_cidrs: Vec::new(),
                max_body_bytes: 1024,
                rate_limit_per_minute: 60,
                deliver_only: false,
                prompt_template: None,
                deliver_to: None,
                deliver_extra: None,
            })
            .await
            .unwrap();

        vault.seal().await;

        let error = store
            .update_webhook(webhook.id, WebhookPatch {
                auth_config: Some(Some(serde_json::json!({ "token": "rotated" }))),
                ..Default::default()
            })
            .await
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("the secrets of the webhook cannot be saved")
        );
    }
}
