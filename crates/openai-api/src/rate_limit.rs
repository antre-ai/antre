//! Fixed one-minute request windows per API key, kept in memory.

use std::time::{Duration, Instant};

use dashmap::DashMap;

const WINDOW: Duration = Duration::from_secs(60);

#[derive(Debug, Default)]
pub struct KeyRateLimiter {
    windows: DashMap<i64, Window>,
}

#[derive(Debug, Clone, Copy)]
struct Window {
    started_at: Instant,
    count: u32,
}

impl KeyRateLimiter {
    /// Count one request for `key_id`. Returns how long to wait when the key
    /// already made `limit` requests in the current window. A `limit` of 0
    /// means no limit.
    pub fn check(&self, key_id: i64, limit: u32) -> Result<(), Duration> {
        self.check_at(key_id, limit, Instant::now())
    }

    fn check_at(&self, key_id: i64, limit: u32, now: Instant) -> Result<(), Duration> {
        if limit == 0 {
            return Ok(());
        }
        let mut window = self.windows.entry(key_id).or_insert(Window {
            started_at: now,
            count: 0,
        });
        let elapsed = now.saturating_duration_since(window.started_at);
        if elapsed >= WINDOW {
            *window = Window {
                started_at: now,
                count: 0,
            };
        }
        if window.count >= limit {
            return Err(WINDOW.saturating_sub(elapsed));
        }
        window.count += 1;
        Ok(())
    }

    /// Forget a key's window, after it was revoked.
    pub fn forget(&self, key_id: i64) {
        self.windows.remove(&key_id);
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn limits_each_key_separately() {
        let limiter = KeyRateLimiter::default();
        let start = Instant::now();
        assert!(limiter.check_at(1, 2, start).is_ok());
        assert!(limiter.check_at(1, 2, start).is_ok());
        let wait = limiter
            .check_at(1, 2, start + Duration::from_secs(10))
            .unwrap_err();
        assert_eq!(wait, Duration::from_secs(50));
        assert!(limiter.check_at(2, 2, start).is_ok());
        assert!(limiter.check_at(1, 2, start + WINDOW).is_ok());
    }

    #[test]
    fn zero_means_unlimited() {
        let limiter = KeyRateLimiter::default();
        let now = Instant::now();
        for _ in 0..1000 {
            assert!(limiter.check_at(1, 0, now).is_ok());
        }
    }

    #[test]
    fn forget_resets_the_window() {
        let limiter = KeyRateLimiter::default();
        let now = Instant::now();
        assert!(limiter.check_at(1, 1, now).is_ok());
        assert!(limiter.check_at(1, 1, now).is_err());
        limiter.forget(1);
        assert!(limiter.check_at(1, 1, now).is_ok());
    }
}
