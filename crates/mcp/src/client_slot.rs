//! Stable handles for replaceable MCP client connections.

use std::sync::{Arc, Mutex};

use tokio::sync::{OwnedRwLockReadGuard, RwLock};

use crate::{auth::SharedAuthProvider, traits::McpClientTrait};

pub(crate) type SharedMcpClient = Arc<RwLock<dyn McpClientTrait>>;

/// A stable per-server handle whose client can be replaced after a restart.
#[derive(Default)]
pub(crate) struct ClientSlot {
    current: RwLock<Option<SharedMcpClient>>,
    sign_in: Mutex<SignIn>,
}

/// The login used by the start that is under way, which nothing else knows yet.
#[derive(Default)]
enum SignIn {
    #[default]
    Unused,
    Used(SharedAuthProvider),
    Retired,
}

impl ClientSlot {
    pub(crate) fn empty() -> Self {
        Self::default()
    }

    pub(crate) fn with_client(client: SharedMcpClient) -> Self {
        Self {
            current: RwLock::new(Some(client)),
            ..Self::default()
        }
    }

    /// Say which login the start uses, before it reads or refreshes it.
    pub(crate) fn use_sign_in(&self, provider: &SharedAuthProvider) {
        let mut sign_in = self.sign_in.lock().unwrap_or_else(|e| e.into_inner());
        if matches!(*sign_in, SignIn::Retired) {
            provider.retire();
        } else {
            *sign_in = SignIn::Used(Arc::clone(provider));
        }
    }

    /// The server is being removed: a start that is under way must save nothing.
    pub(crate) fn retire_sign_in(&self) {
        let mut sign_in = self.sign_in.lock().unwrap_or_else(|e| e.into_inner());
        if let SignIn::Used(provider) = std::mem::replace(&mut *sign_in, SignIn::Retired) {
            provider.retire();
        }
    }

    pub(crate) async fn current(&self) -> Option<SharedMcpClient> {
        self.current.read().await.clone()
    }

    pub(crate) async fn read_client(&self) -> Option<OwnedRwLockReadGuard<dyn McpClientTrait>> {
        let current = self.current.read().await;
        let client = current.as_ref()?.clone();

        // Keep the slot read-locked until the client is read-locked. A restart
        // therefore cannot remove and close this client between the two steps.
        Some(client.read_owned().await)
    }

    pub(crate) async fn replace(&self, client: SharedMcpClient) -> Option<SharedMcpClient> {
        self.current.write().await.replace(client)
    }

    pub(crate) async fn take(&self) -> Option<SharedMcpClient> {
        self.current.write().await.take()
    }
}
