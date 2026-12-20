use {async_trait::async_trait, serde::Serialize};

use crate::Result;

/// A persisted channel configuration.
#[derive(Debug, Clone, Serialize)]
pub struct StoredChannel {
    pub account_id: String,
    pub channel_type: String,
    pub config: serde_json::Value,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Persistent storage for channel configurations.
#[async_trait]
pub trait ChannelStore: Send + Sync {
    async fn list(&self) -> Result<Vec<StoredChannel>>;

    /// Every channel, with its settings as they are stored: the secrets stay
    /// encrypted, and damaged settings are null.
    ///
    /// For when no channel may be missed: `list` fails as a whole when the
    /// settings of one cannot be read. The default is for a store that has
    /// nothing to decrypt.
    async fn list_as_stored(&self) -> Result<Vec<StoredChannel>> {
        self.list().await
    }

    async fn get(&self, channel_type: &str, account_id: &str) -> Result<Option<StoredChannel>>;
    async fn upsert(&self, channel: StoredChannel) -> Result<()>;
    async fn delete(&self, channel_type: &str, account_id: &str) -> Result<()>;
}
