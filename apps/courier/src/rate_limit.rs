//! Keyed token-bucket rate limiter with a bounded key set.

use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

struct Bucket {
    tokens: f64,
    updated: Instant,
}

pub struct RateLimiter {
    capacity: f64,
    refill_per_sec: f64,
    max_keys: usize,
    buckets: Mutex<HashMap<String, Bucket>>,
}

impl RateLimiter {
    /// `per_window` requests every `window`, with bursts up to `per_window`.
    /// At most `max_keys` keys are tracked: under a flood of new keys the
    /// limiter refuses them rather than growing without bound.
    #[must_use]
    pub fn new(per_window: u32, window: Duration, max_keys: usize) -> Self {
        let capacity = f64::from(per_window.max(1));
        Self {
            capacity,
            refill_per_sec: capacity / window.as_secs_f64().max(f64::EPSILON),
            max_keys,
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// Take one token for `key`, or say how long until one is available.
    pub fn check(&self, key: &str) -> Result<(), Duration> {
        self.check_at(key, Instant::now())
    }

    fn check_at(&self, key: &str, now: Instant) -> Result<(), Duration> {
        let mut buckets = self.buckets.lock().unwrap_or_else(|e| e.into_inner());
        if !buckets.contains_key(key) && buckets.len() >= self.max_keys {
            let (capacity, refill) = (self.capacity, self.refill_per_sec);
            buckets.retain(|_, bucket| {
                bucket.tokens + now.duration_since(bucket.updated).as_secs_f64() * refill < capacity
            });
            if buckets.len() >= self.max_keys {
                return Err(Duration::from_secs(1));
            }
        }
        let bucket = buckets.entry(key.to_string()).or_insert(Bucket {
            tokens: self.capacity,
            updated: now,
        });
        let elapsed = now.duration_since(bucket.updated).as_secs_f64();
        bucket.tokens = (bucket.tokens + elapsed * self.refill_per_sec).min(self.capacity);
        bucket.updated = now;
        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            Ok(())
        } else {
            Err(Duration::from_secs_f64(
                (1.0 - bucket.tokens) / self.refill_per_sec,
            ))
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn bursts_then_refills() {
        let limiter = RateLimiter::new(3, Duration::from_secs(3), 10);
        let start = Instant::now();
        for _ in 0..3 {
            assert!(limiter.check_at("a", start).is_ok());
        }
        let wait = limiter.check_at("a", start).unwrap_err();
        assert!(wait <= Duration::from_secs(1) && wait > Duration::ZERO);
        assert!(limiter.check_at("b", start).is_ok(), "keys are independent");
        assert!(
            limiter
                .check_at("a", start + Duration::from_secs(1))
                .is_ok()
        );
    }

    #[test]
    fn key_set_is_bounded_and_idle_keys_are_reclaimed() {
        let limiter = RateLimiter::new(1, Duration::from_secs(10), 2);
        let start = Instant::now();
        assert!(limiter.check_at("a", start).is_ok());
        assert!(limiter.check_at("b", start).is_ok());
        assert!(
            limiter.check_at("c", start).is_err(),
            "a third key must be refused while both buckets are in use"
        );
        let later = start + Duration::from_secs(11);
        assert!(
            limiter.check_at("c", later).is_ok(),
            "refilled buckets are dropped to make room"
        );
    }
}
