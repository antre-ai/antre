//! Discovered hooks with the live call statistics and broken state of the
//! running registry, as the Hooks page shows them.

use std::sync::atomic::Ordering;

use crate::state::{DiscoveredHookInfo, GatewayInner};

/// The discovered hooks, each with its calls, failures, average latency and,
/// when its command could not run, why it stopped.
#[must_use]
pub fn hooks_with_live_stats(inner: &GatewayInner) -> Vec<DiscoveredHookInfo> {
    let mut hooks = inner.discovered_hooks.clone();
    let Some(registry) = inner.hook_registry.as_ref() else {
        return hooks;
    };
    for hook in &mut hooks {
        if let Some(stats) = registry.handler_stats(&hook.name) {
            let calls = stats.call_count.load(Ordering::Relaxed);
            hook.call_count = calls;
            hook.failure_count = stats.failure_count.load(Ordering::Relaxed);
            hook.avg_latency_ms = stats
                .total_latency_us
                .load(Ordering::Relaxed)
                .checked_div(calls)
                .unwrap_or(0)
                / 1000;
        }
        hook.broken = registry.broken_reason(&hook.name);
    }
    hooks
}
