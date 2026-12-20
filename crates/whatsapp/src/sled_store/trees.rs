//! The open sled database of one account.

use std::{
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicI32, Ordering},
    },
    time::Duration,
};

#[derive(Debug, thiserror::Error)]
pub enum CloseError {
    #[error("the store of this WhatsApp account is closed")]
    Closed,
    #[error("the store of this WhatsApp account is still in use")]
    Busy,
    #[error(transparent)]
    Sled(#[from] sled::Error),
    #[error(transparent)]
    Task(#[from] tokio::task::JoinError),
}

pub(super) struct Trees {
    pub(super) identities: sled::Tree,
    pub(super) sessions: sled::Tree,
    pub(super) prekeys: sled::Tree,
    pub(super) signed_prekeys: sled::Tree,
    pub(super) sender_keys: sled::Tree,
    pub(super) sync_keys: sled::Tree,
    pub(super) app_state_versions: sled::Tree,
    pub(super) mutation_macs: sled::Tree,
    pub(super) mutation_mac_indexes: sled::Tree,
    pub(super) device_data: sled::Tree,
    pub(super) lid_mappings: sled::Tree,
    pub(super) pn_mappings: sled::Tree,
    pub(super) device_list_records: sled::Tree,
    pub(super) sender_key_devices: sled::Tree,
    pub(super) base_keys: sled::Tree,
    pub(super) tc_tokens: sled::Tree,
    pub(super) sent_messages: sled::Tree,
    pub(super) msg_secrets: sled::Tree,
    device_id: AtomicI32,
    // Drop the tree handles before the database releases its file lock.
    db: sled::Db,
}

impl Trees {
    pub(super) fn open(path: impl AsRef<Path>) -> Result<Self, sled::Error> {
        let db = sled::open(path)?;

        let device_id = db
            .open_tree("device_id")?
            .get(b"counter")?
            .and_then(|bytes| bytes.as_ref().try_into().ok())
            .map(i32::from_le_bytes)
            .unwrap_or(0);

        Ok(Self {
            identities: db.open_tree("identities")?,
            sessions: db.open_tree("sessions")?,
            prekeys: db.open_tree("prekeys")?,
            signed_prekeys: db.open_tree("signed_prekeys")?,
            sender_keys: db.open_tree("sender_keys")?,
            sync_keys: db.open_tree("sync_keys")?,
            app_state_versions: db.open_tree("app_state_versions")?,
            mutation_macs: db.open_tree("mutation_macs")?,
            mutation_mac_indexes: db.open_tree("mutation_mac_indexes")?,
            device_data: db.open_tree("device_data")?,
            lid_mappings: db.open_tree("lid_mappings")?,
            pn_mappings: db.open_tree("pn_mappings")?,
            device_list_records: db.open_tree("device_list_records")?,
            sender_key_devices: db.open_tree("sender_key_devices")?,
            base_keys: db.open_tree("base_keys")?,
            tc_tokens: db.open_tree("tc_tokens")?,
            sent_messages: db.open_tree("sent_messages")?,
            msg_secrets: db.open_tree("msg_secrets")?,
            device_id: AtomicI32::new(device_id),
            db,
        })
    }

    pub(super) fn next_device_id(&self) -> Result<i32, sled::Error> {
        let id = self.device_id.fetch_add(1, Ordering::SeqCst);
        self.db
            .open_tree("device_id")?
            .insert(b"counter", &(id + 1).to_le_bytes())?;
        Ok(id)
    }

    /// Wait for the operations in progress, then close the database. Only the
    /// last handle releases the lock on the folder.
    pub(super) async fn close(self: Arc<Self>) -> Result<(), CloseError> {
        let mut shared = self;
        let trees = loop {
            match Arc::try_unwrap(shared) {
                Ok(trees) => break trees,
                Err(still_shared) => shared = still_shared,
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        };
        tokio::task::spawn_blocking(move || {
            // Take the tree handles too: a closure only captures the fields it names.
            let trees = trees;
            trees.db.flush().map(drop)
        })
        .await??;
        Ok(())
    }
}
