//! Who drives a chat's browser: while the user holds it from the Browser
//! pane, the agent's `browser` actions wait instead of fighting the user
//! for the page.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use tokio::sync::Notify;

#[derive(Debug, Default)]
pub struct BrowserTakeover {
    /// Number of live views holding each chat session's browser.
    holders: Mutex<HashMap<String, usize>>,
    changed: Notify,
}

/// Control of one session's browser; released when dropped, so a pane that
/// closes or loses its connection always hands control back.
#[derive(Debug)]
pub struct TakeoverGuard {
    takeover: Arc<BrowserTakeover>,
    session: String,
}

impl Drop for TakeoverGuard {
    fn drop(&mut self) {
        let mut holders = self
            .takeover
            .holders
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(count) = holders.get_mut(&self.session) {
            *count = count.saturating_sub(1);
            if *count == 0 {
                holders.remove(&self.session);
            }
        }
        drop(holders);
        self.takeover.changed.notify_waiters();
    }
}

impl BrowserTakeover {
    #[must_use]
    pub fn take(self: &Arc<Self>, session: &str) -> TakeoverGuard {
        *self
            .holders
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(session.to_string())
            .or_default() += 1;
        self.changed.notify_waiters();
        TakeoverGuard {
            takeover: Arc::clone(self),
            session: session.to_string(),
        }
    }

    #[must_use]
    pub fn is_held(&self, session: &str) -> bool {
        self.holders
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains_key(session)
    }

    /// Wait until the user hands `session` back, at most `limit`. Returns
    /// whether it is free.
    pub async fn wait_released(&self, session: &str, limit: Duration) -> bool {
        let deadline = tokio::time::Instant::now() + limit;
        loop {
            // Registered before the check, so a release in between still wakes us.
            let changed = self.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            if !self.is_held(session) {
                return true;
            }
            if tokio::time::timeout_at(deadline, changed).await.is_err() {
                return !self.is_held(session);
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn guards_count_holders_and_release_on_drop() {
        let takeover = Arc::new(BrowserTakeover::default());
        let first = takeover.take("s");
        let second = takeover.take("s");
        assert!(takeover.is_held("s"));
        assert!(!takeover.is_held("other"));
        drop(first);
        assert!(takeover.is_held("s"));
        drop(second);
        assert!(!takeover.is_held("s"));
    }

    #[tokio::test]
    async fn waiting_ends_on_release_or_after_the_limit() {
        let takeover = Arc::new(BrowserTakeover::default());
        assert!(takeover.wait_released("s", Duration::ZERO).await);

        let guard = takeover.take("s");
        assert!(!takeover.wait_released("s", Duration::from_millis(20)).await);

        let waiter = {
            let takeover = Arc::clone(&takeover);
            tokio::spawn(async move { takeover.wait_released("s", Duration::from_secs(5)).await })
        };
        tokio::time::sleep(Duration::from_millis(20)).await;
        drop(guard);
        assert!(waiter.await.unwrap());
    }
}
