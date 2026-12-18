//! What users are told about a run refused by its providers. Only typed causes
//! are shown: the providers' own answers stay in the logs.

use {
    antre_agents::{
        model::AccountRef,
        provider_error::{ProviderError, ProviderFailure, QuotaWindow, Refusal},
    },
    serde::{Deserialize, Serialize},
    serde_json::Value,
    time::OffsetDateTime,
};

use super::plan::NextAttempt;

/// Why a provider refused, as the web chat labels it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RefusalReason {
    QuotaExhausted,
    RateLimited,
    Billing,
    Auth,
    Unavailable,
    Error,
}

impl From<&ProviderError> for RefusalReason {
    fn from(error: &ProviderError) -> Self {
        match error {
            ProviderError::QuotaExhausted { .. } => Self::QuotaExhausted,
            ProviderError::RateLimited { .. } => Self::RateLimited,
            ProviderError::Auth => Self::Auth,
            ProviderError::Billing => Self::Billing,
            ProviderError::Server { .. } | ProviderError::Network => Self::Unavailable,
            ProviderError::ContextWindowExceeded { .. }
            | ProviderError::InvalidRequest
            | ProviderError::Other => Self::Error,
        }
    }
}

impl RefusalReason {
    /// Whether it lasts until the user does something.
    fn needs_user(self) -> bool {
        matches!(self, Self::Auth | Self::Billing)
    }

    fn text(self) -> &'static str {
        match self {
            Self::QuotaExhausted => "quota used up",
            Self::RateLimited => "rate limited",
            Self::Billing => "out of credit",
            Self::Auth => "key refused",
            Self::Unavailable => "unavailable",
            Self::Error => "request failed",
        }
    }
}

/// One provider's, or account's, short reason.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderReason {
    pub provider: String,
    #[serde(default)]
    pub account: Option<AccountRef>,
    pub reason: RefusalReason,
}

/// `kimi-code (Work)`: a provider, and the account when it has one.
fn provider_name(provider: &str, account: Option<&AccountRef>) -> String {
    match account {
        Some(account) => format!("{provider} ({})", account.label),
        None => provider.to_string(),
    }
}

/// One reason per provider, account and cause, in chain order.
fn reasons(refusals: &[Refusal]) -> Vec<ProviderReason> {
    let mut reasons: Vec<ProviderReason> = Vec::new();
    for refusal in refusals {
        let reason = ProviderReason {
            provider: refusal.provider.clone(),
            account: refusal.account.clone(),
            reason: RefusalReason::from(&refusal.error),
        };
        if !reasons.contains(&reason) {
            reasons.push(reason);
        }
    }
    reasons
}

/// The problems a wait would hide although only the user can fix them.
#[must_use]
pub(super) fn to_fix(failure: &ProviderFailure) -> Vec<ProviderReason> {
    reasons(&failure.refusals())
        .into_iter()
        .filter(|reason| reason.reason.needs_user())
        .collect()
}

fn list(reasons: &[ProviderReason]) -> String {
    reasons
        .iter()
        .map(|reason| {
            let name = provider_name(&reason.provider, reason.account.as_ref());
            format!("{name}: {}", reason.reason.text())
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// `text`, followed by `label` and the reasons when there are any.
fn with_list(text: String, label: &str, reasons: &[ProviderReason]) -> String {
    if reasons.is_empty() {
        return text;
    }
    format!("{text} {label}{}.", list(reasons))
}

/// `HH:MM` in the user's timezone (IANA name), else UTC.
pub(super) fn format_local(at: OffsetDateTime, timezone: Option<&str>) -> String {
    #[cfg(any(feature = "web-ui", feature = "push-notifications"))]
    if let Some(local) = in_timezone(at, timezone) {
        return local.format("%H:%M %Z").to_string();
    }
    let _ = timezone;
    format!("{:02}:{:02} UTC", at.hour(), at.minute())
}

/// With the day, for a reset that may be days away.
fn format_local_day(at: OffsetDateTime, timezone: Option<&str>) -> String {
    #[cfg(any(feature = "web-ui", feature = "push-notifications"))]
    if let Some(local) = in_timezone(at, timezone) {
        return local.format("%Y-%m-%d %H:%M %Z").to_string();
    }
    format!("{} {}", at.date(), format_local(at, timezone))
}

#[cfg(any(feature = "web-ui", feature = "push-notifications"))]
fn in_timezone(
    at: OffsetDateTime,
    timezone: Option<&str>,
) -> Option<chrono::DateTime<chrono_tz::Tz>> {
    let tz = timezone?.trim().parse::<chrono_tz::Tz>().ok()?;
    let utc = chrono::DateTime::from_timestamp(at.unix_timestamp(), 0)?;
    Some(utc.with_timezone(&tz))
}

/// What ran out: the clients' `errors:chat.quotaWindow` key, and in words.
fn limit_names(error: &ProviderError) -> (&'static str, &'static str) {
    let window = match error {
        ProviderError::QuotaExhausted { window, .. } => *window,
        _ => return ("rate", "request "),
    };
    let words = match window {
        QuotaWindow::Rolling5h => "5-hour ",
        QuotaWindow::Daily => "daily ",
        QuotaWindow::Weekly => "weekly ",
        QuotaWindow::Monthly => "monthly ",
        QuotaWindow::Unknown => "",
    };
    let key = crate::plan_limits::window_name(window).unwrap_or("unknown");
    (key, words)
}

fn millis(at: OffsetDateTime) -> i64 {
    at.unix_timestamp() * 1000
}

/// The error object broadcast and sent to channels for a parked run.
#[must_use]
pub(crate) fn waiting_error(
    failure: &ProviderFailure,
    next: NextAttempt,
    timezone: Option<&str>,
) -> Value {
    let (window, words) = limit_names(&failure.error);
    let time = format_local(next.at, timezone);
    let reset = next.resets_at.map(|at| format_local_day(at, timezone));
    let (plan, detail_key) = match (&reset, next.probing) {
        (Some(_), None) => (
            format!("Resuming automatically at {time}."),
            "errors:chat.quotaWait.detailReset",
        ),
        (Some(reset), Some(_)) => (
            format!(
                "It resets on {reset}, but another provider may answer sooner. \
                 Next attempt at {time}."
            ),
            "errors:chat.quotaWait.detailSooner",
        ),
        (None, _) => (
            format!("The reset time is unknown. Next attempt at {time}."),
            "errors:chat.quotaWait.detailUnknown",
        ),
    };
    let reasons = to_fix(failure);
    let name = provider_name(&failure.provider, failure.account.as_ref());
    let sentence = format!("The {words}{name} quota is used up. {plan}");
    serde_json::json!({
        "type": "quota_wait",
        "icon": "\u{23F3}",
        "title": "Waiting for quota",
        "title_key": "errors:chat.quotaWait.title",
        "detail": with_list(sentence, "To fix: ", &reasons),
        "detail_key": detail_key,
        "detail_params": {
            "window": window,
            "provider": name,
            "time": time,
            "reset": reset,
        },
        "provider": failure.provider,
        "account": failure.account,
        "reasons": reasons,
        "resetsAt": next.resets_at.map(millis),
        "nextAttemptAt": millis(next.at),
        "repeat": next.repeat,
        "canCancel": true,
    })
}

/// The error object for a run its providers refused and that does not wait,
/// or `None` when the provider's own error is the better explanation.
#[must_use]
pub(super) fn refused_error(failure: &ProviderFailure, timezone: Option<&str>) -> Option<Value> {
    if let ProviderError::QuotaExhausted { resets_at, .. } = &failure.error {
        return Some(exhausted_error(failure, *resets_at, timezone));
    }
    if failure.chain.is_empty() {
        return None;
    }
    let reasons = reasons(&failure.chain);
    Some(serde_json::json!({
        "type": "providers_failed",
        "icon": "\u{26A0}\u{FE0F}",
        "title": "No provider could answer",
        "title_key": "errors:chat.providersFailed.title",
        "detail": with_list("Every provider failed.".into(), "", &reasons),
        "detail_key": "errors:chat.providersFailed.detail",
        "reasons": reasons,
    }))
}

fn exhausted_error(
    failure: &ProviderFailure,
    resets_at: Option<OffsetDateTime>,
    timezone: Option<&str>,
) -> Value {
    let (window, words) = limit_names(&failure.error);
    let time = resets_at.map(|at| format_local_day(at, timezone));
    let (reset, detail_key) = match &time {
        Some(time) => (
            format!("It resets on {time}."),
            "errors:chat.quotaExhausted.detailReset",
        ),
        None => (
            "The provider did not say when it resets.".to_string(),
            "errors:chat.quotaExhausted.detailUnknown",
        ),
    };
    let mut others = reasons(&failure.chain);
    others.retain(|reason| {
        reason.provider != failure.provider
            || reason.account != failure.account
            || reason.reason != RefusalReason::QuotaExhausted
    });
    let name = provider_name(&failure.provider, failure.account.as_ref());
    let sentence = format!("The {words}{name} quota is used up. {reset}");
    serde_json::json!({
        "type": "quota_exhausted",
        "icon": "\u{26A0}\u{FE0F}",
        "title": "Quota used up",
        "title_key": "errors:chat.quotaExhausted.title",
        "detail": with_list(sentence, "Other providers: ", &others),
        "detail_key": detail_key,
        "detail_params": {
            "window": window,
            "provider": name,
            "time": time,
        },
        "provider": failure.provider,
        "account": failure.account,
        "reasons": others,
        "resetsAt": resets_at.map(millis),
    })
}

/// The text kept as the run's error: ours rather than the provider's raw
/// answer, which goals and `send_sync` callers would show.
#[must_use]
pub(crate) fn run_error_text(error_obj: &Value, raw: &str) -> String {
    error_obj
        .get("detail")
        .and_then(Value::as_str)
        .filter(|_| error_obj.get("reasons").is_some())
        .unwrap_or(raw)
        .to_string()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {
        super::{
            super::plan::{
                Probing,
                tests::{chain, quota, rate},
            },
            *,
        },
        time::macros::datetime,
    };

    const AT: OffsetDateTime = datetime!(2026-11-27 12:15 UTC);

    fn at_reset() -> NextAttempt {
        NextAttempt {
            at: AT,
            resets_at: Some(AT),
            probing: None,
            repeat: false,
        }
    }

    fn probe(resets_at: Option<OffsetDateTime>) -> NextAttempt {
        NextAttempt {
            at: AT,
            resets_at,
            probing: Some(Probing {
                since: AT,
                attempts: 1,
            }),
            repeat: false,
        }
    }

    #[test]
    fn a_known_reset_is_the_resume_time() {
        let failure = chain(0, &[("zai-code", quota(Some(AT), QuotaWindow::Rolling5h))]);
        let error = waiting_error(&failure, at_reset(), None);
        assert_eq!(error["type"], "quota_wait");
        assert_eq!(error["canCancel"], true);
        assert_eq!(error["resetsAt"], AT.unix_timestamp() * 1000);
        assert_eq!(
            error["detail"],
            "The 5-hour zai-code quota is used up. Resuming automatically at 12:15 UTC."
        );
    }

    #[test]
    fn an_unknown_reset_is_never_shown_as_one() {
        let failure = chain(0, &[("kimi-code", quota(None, QuotaWindow::Rolling5h))]);
        let error = waiting_error(&failure, probe(None), None);
        assert_eq!(error["resetsAt"], Value::Null);
        assert_eq!(error["nextAttemptAt"], AT.unix_timestamp() * 1000);
        assert_eq!(
            error["detail"],
            "The 5-hour kimi-code quota is used up. The reset time is unknown. \
             Next attempt at 12:15 UTC."
        );
        assert_eq!(error["detail_params"]["window"], "5h");
    }

    #[test]
    fn an_earlier_try_is_not_the_reset() {
        let reset = datetime!(2026-11-27 18:30 UTC);
        let failure = chain(1, &[
            ("openai", ProviderError::Network),
            ("zai-code", quota(Some(reset), QuotaWindow::Weekly)),
        ]);
        let error = waiting_error(&failure, probe(Some(reset)), None);
        assert_eq!(error["resetsAt"], reset.unix_timestamp() * 1000);
        assert_eq!(error["nextAttemptAt"], AT.unix_timestamp() * 1000);
        assert_eq!(error["detail_key"], "errors:chat.quotaWait.detailSooner");
        assert_eq!(
            error["detail"],
            "The weekly zai-code quota is used up. It resets on 2026-11-27 18:30 UTC, but \
             another provider may answer sooner. Next attempt at 12:15 UTC."
        );
        assert_eq!(error["reasons"], serde_json::json!([]));
    }

    #[test]
    fn a_wait_names_what_the_user_can_fix() {
        let failure = chain(1, &[
            ("openai", ProviderError::Auth),
            ("zai-code", quota(Some(AT), QuotaWindow::Rolling5h)),
            ("anthropic", ProviderError::Billing),
            ("mistral", ProviderError::Server { status: 503 }),
        ]);
        let error = waiting_error(&failure, at_reset(), None);
        assert_eq!(
            error["reasons"],
            serde_json::json!([
                { "provider": "openai", "account": null, "reason": "auth" },
                { "provider": "anthropic", "account": null, "reason": "billing" },
            ])
        );
        assert!(
            error["detail"]
                .as_str()
                .unwrap()
                .ends_with("To fix: openai: key refused; anthropic: out of credit.")
        );
    }

    #[test]
    fn no_quota_gives_one_short_reason_per_provider() {
        let failure = chain(0, &[
            ("openai", ProviderError::Server { status: 503 }),
            ("openai", ProviderError::Server { status: 500 }),
            ("zai-code", ProviderError::Auth),
            ("ollama", ProviderError::Network),
            ("custom", ProviderError::Other),
        ]);
        let error = refused_error(&failure, None).unwrap();
        assert_eq!(error["type"], "providers_failed");
        assert_eq!(
            error["detail"],
            "Every provider failed. openai: unavailable; zai-code: key refused; \
             ollama: unavailable; custom: request failed."
        );
        assert!(!error.to_string().contains("raw"));
        assert_eq!(run_error_text(&error, "raw"), error["detail"]);
    }

    #[test]
    fn a_quota_that_is_not_waited_for_reads_well() {
        let far = datetime!(2026-12-20 08:00 UTC);
        let failure = chain(0, &[
            ("kimi-code", quota(Some(far), QuotaWindow::Monthly)),
            ("kimi-code", quota(Some(far), QuotaWindow::Monthly)),
            ("openai", ProviderError::Auth),
        ]);
        let error = refused_error(&failure, None).unwrap();
        assert_eq!(
            error["detail"],
            "The monthly kimi-code quota is used up. It resets on 2026-12-20 08:00 UTC. \
             Other providers: openai: key refused."
        );
        let unknown = ProviderFailure::new(quota(None, QuotaWindow::Monthly), "kimi-code", "raw");
        assert_eq!(
            refused_error(&unknown, None).unwrap()["detail"],
            "The monthly kimi-code quota is used up. The provider did not say when it resets."
        );
    }

    #[test]
    fn accounts_of_one_provider_are_told_apart() {
        let account = |slug: &str, label: &str| AccountRef {
            id: format!("acc_{slug}"),
            slug: slug.into(),
            label: label.into(),
        };
        let mut failure = chain(0, &[
            ("kimi-code", quota(Some(AT), QuotaWindow::Rolling5h)),
            ("kimi-code", ProviderError::Auth),
        ]);
        failure.account = Some(account("work", "Work"));
        failure.chain[0].account = failure.account.clone();
        failure.chain[1].account = Some(account("home", "Home"));
        let error = waiting_error(&failure, at_reset(), None);
        assert_eq!(error["provider"], "kimi-code");
        assert_eq!(error["account"]["id"], "acc_work");
        assert_eq!(
            error["detail"],
            "The 5-hour kimi-code (Work) quota is used up. Resuming automatically at \
             12:15 UTC. To fix: kimi-code (Home): key refused."
        );
        let error = refused_error(&failure, None).unwrap();
        assert_eq!(error["reasons"][0]["account"]["slug"], "home");
    }

    #[test]
    fn a_single_provider_keeps_its_own_error() {
        let auth = ProviderFailure::new(ProviderError::Auth, "p", "denied");
        assert!(refused_error(&auth, None).is_none());
        let other = serde_json::json!({ "type": "api_error", "detail": "Bad gateway" });
        assert_eq!(run_error_text(&other, "HTTP 502"), "HTTP 502");
    }

    #[test]
    fn throttling_is_called_a_request_quota() {
        let failure = chain(0, &[("zai-code", rate(Some(600)))]);
        let error = waiting_error(&failure, at_reset(), None);
        assert_eq!(error["detail_params"]["window"], "rate");
        assert!(
            error["detail"]
                .as_str()
                .unwrap()
                .starts_with("The request zai-code quota")
        );
    }

    #[cfg(any(feature = "web-ui", feature = "push-notifications"))]
    #[test]
    fn times_are_shown_in_the_user_timezone() {
        let at = datetime!(2026-11-27 23:30 UTC);
        assert_eq!(format_local(at, Some("Europe/Paris")), "00:30 CET");
        assert_eq!(format_local(at, Some("Not/AZone")), "23:30 UTC");
        assert_eq!(
            format_local_day(at, Some("Europe/Paris")),
            "2026-11-28 00:30 CET"
        );
    }
}
