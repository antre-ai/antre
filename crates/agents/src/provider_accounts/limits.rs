//! Why accounts are skipped: one limit of each kind per account,
//! process-wide, because pools are rebuilt with the registry.

use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex, OnceLock, RwLock},
    time::Duration,
};

use {antre_common::AccountLimitKind, time::OffsetDateTime};

use crate::provider_error::{LimitScope, ProviderError, QuotaWindow, UNKNOWN_QUOTA_RECHECK};

/// How long an account is skipped after a rate limit with no `Retry-After`.
pub(super) const RATE_LIMIT_DEFAULT: Duration = Duration::from_secs(60);

/// An account skipped until `until`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountLimit {
    pub account_id: String,
    pub kind: AccountLimitKind,
    pub until: OffsetDateTime,
    /// `false` when `until` is only when the account is tried again.
    pub reset_known: bool,
    pub reported_at: OffsetDateTime,
    /// The provider's own message, for the UI tooltip.
    pub message: String,
}

fn quota_kind(window: QuotaWindow) -> AccountLimitKind {
    match window {
        QuotaWindow::Rolling5h => AccountLimitKind::Quota5h,
        QuotaWindow::Daily => AccountLimitKind::QuotaDaily,
        QuotaWindow::Weekly => AccountLimitKind::QuotaWeekly,
        QuotaWindow::Monthly => AccountLimitKind::QuotaMonthly,
        QuotaWindow::Unknown => AccountLimitKind::QuotaUnknown,
    }
}

impl AccountLimit {
    pub(super) fn from_failure(
        account_id: &str,
        error: &ProviderError,
        message: &str,
        now: OffsetDateTime,
    ) -> Option<Self> {
        let (kind, until) = match error {
            ProviderError::RateLimited { retry_after, .. } => (
                AccountLimitKind::RateLimit,
                now + retry_after.unwrap_or(RATE_LIMIT_DEFAULT),
            ),
            ProviderError::QuotaExhausted { resets_at, window } => (
                quota_kind(*window),
                resets_at.unwrap_or(now + UNKNOWN_QUOTA_RECHECK),
            ),
            ProviderError::Auth => (AccountLimitKind::Auth, now + UNKNOWN_QUOTA_RECHECK),
            ProviderError::Billing => (AccountLimitKind::Billing, now + UNKNOWN_QUOTA_RECHECK),
            _ => return None,
        };
        Some(Self {
            account_id: account_id.to_string(),
            kind,
            until,
            reset_known: error.retry_instant(now).is_some(),
            reported_at: now,
            message: message.to_string(),
        })
    }

    /// The limit as a provider error measured from `now`, so a caller that
    /// waits for the reset waits for what is left of it.
    pub(super) fn to_error(&self, now: OffsetDateTime) -> ProviderError {
        let quota = |window| ProviderError::QuotaExhausted {
            resets_at: self.reset_known.then_some(self.until),
            window,
        };
        match self.kind {
            AccountLimitKind::RateLimit => ProviderError::RateLimited {
                retry_after: Duration::try_from(self.until - now).ok(),
                scope: LimitScope::Unknown,
            },
            AccountLimitKind::Quota5h => quota(QuotaWindow::Rolling5h),
            AccountLimitKind::QuotaDaily => quota(QuotaWindow::Daily),
            AccountLimitKind::QuotaWeekly => quota(QuotaWindow::Weekly),
            AccountLimitKind::QuotaMonthly => quota(QuotaWindow::Monthly),
            AccountLimitKind::QuotaUnknown => quota(QuotaWindow::Unknown),
            AccountLimitKind::Auth => ProviderError::Auth,
            AccountLimitKind::Billing => ProviderError::Billing,
        }
    }

    /// Whether the only account of a call is worth a request all the same:
    /// nobody said when the limit lifts and it may already have.
    pub(super) fn is_a_guess(&self) -> bool {
        self.kind.is_credential_problem()
            || (self.kind == AccountLimitKind::RateLimit && !self.reset_known)
    }
}

type Limits = HashMap<String, BTreeMap<AccountLimitKind, AccountLimit>>;

fn limits() -> &'static Mutex<Limits> {
    static LIMITS: OnceLock<Mutex<Limits>> = OnceLock::new();
    LIMITS.get_or_init(|| Mutex::new(HashMap::new()))
}

type Observer = Arc<dyn Fn(&AccountLimit) + Send + Sync>;
type ClearObserver = Arc<dyn Fn(&str) + Send + Sync>;

fn observer() -> &'static RwLock<Option<Observer>> {
    static OBSERVER: OnceLock<RwLock<Option<Observer>>> = OnceLock::new();
    OBSERVER.get_or_init(|| RwLock::new(None))
}

fn clear_observer() -> &'static RwLock<Option<ClearObserver>> {
    static OBSERVER: OnceLock<RwLock<Option<ClearObserver>>> = OnceLock::new();
    OBSERVER.get_or_init(|| RwLock::new(None))
}

/// Called on each new limit, so that it can be stored. It runs inside the
/// call that met the limit: it must not block.
pub fn set_account_limit_observer(notify: Box<dyn Fn(&AccountLimit) + Send + Sync>) {
    *observer().write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::from(notify));
}

/// Called with the account id each time an account's limits are forgotten,
/// so that the stored ones go too. Same rules as the limit observer.
pub fn set_account_limits_cleared_observer(notify: Box<dyn Fn(&str) + Send + Sync>) {
    *clear_observer().write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::from(notify));
}

fn notify_cleared(account_id: &str) {
    let notify = clear_observer()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    if let Some(notify) = notify {
        notify(account_id);
    }
}

/// The limits that hold an account back now, one per kind.
#[must_use]
pub fn account_limits_of(account_id: &str) -> Vec<AccountLimit> {
    let now = OffsetDateTime::now_utc();
    limits()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(account_id)
        .into_iter()
        .flat_map(BTreeMap::values)
        .filter(|limit| limit.until > now)
        .cloned()
        .collect()
}

/// Every account limit that has not lifted yet.
#[must_use]
pub fn account_limits() -> Vec<AccountLimit> {
    let now = OffsetDateTime::now_utc();
    let mut known = limits().lock().unwrap_or_else(|e| e.into_inner());
    known.retain(|_, kinds| {
        kinds.retain(|_, limit| limit.until > now);
        !kinds.is_empty()
    });
    known.values().flat_map(BTreeMap::values).cloned().collect()
}

/// Forget an account's limits: the user replaced its key, removed it, or
/// asked to try it again.
pub fn clear_account_limits(account_id: &str) {
    limits()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(account_id);
    crate::provider_chain::forget_account_blocks(account_id);
    notify_cleared(account_id);
}

/// Forget the limits a successful call has just disproved: the account
/// answers, whatever was said about it before.
pub(super) fn clear_disproved_limits(account_id: &str) {
    let had_any = limits()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(account_id)
        .is_some();
    if had_any {
        crate::provider_chain::forget_account_blocks(account_id);
        notify_cleared(account_id);
    }
}

/// Put back the limits stored before a restart. The observer is not called.
pub fn restore_account_limits(stored: Vec<AccountLimit>) {
    let now = OffsetDateTime::now_utc();
    let mut known = limits().lock().unwrap_or_else(|e| e.into_inner());
    for limit in stored.into_iter().filter(|limit| limit.until > now) {
        known
            .entry(limit.account_id.clone())
            .or_default()
            .entry(limit.kind)
            .or_insert(limit);
    }
}

pub(super) fn record_limit(limit: AccountLimit) {
    limits()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .entry(limit.account_id.clone())
        .or_default()
        .insert(limit.kind, limit.clone());
    let notify = observer().read().unwrap_or_else(|e| e.into_inner()).clone();
    if let Some(notify) = notify {
        notify(&limit);
    }
}
