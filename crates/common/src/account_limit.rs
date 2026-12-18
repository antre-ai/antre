//! Why a provider account is skipped, shared by the calls that find out and
//! the database that remembers.

use serde::{Deserialize, Serialize};

/// One account can have one limit of each kind at a time.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum AccountLimitKind {
    #[serde(rename = "rate_limit")]
    RateLimit,
    #[serde(rename = "quota_5h")]
    Quota5h,
    #[serde(rename = "quota_daily")]
    QuotaDaily,
    #[serde(rename = "quota_weekly")]
    QuotaWeekly,
    #[serde(rename = "quota_monthly")]
    QuotaMonthly,
    #[serde(rename = "quota_unknown")]
    QuotaUnknown,
    #[serde(rename = "auth")]
    Auth,
    #[serde(rename = "billing")]
    Billing,
}

impl AccountLimitKind {
    pub const ALL: [Self; 8] = [
        Self::RateLimit,
        Self::Quota5h,
        Self::QuotaDaily,
        Self::QuotaWeekly,
        Self::QuotaMonthly,
        Self::QuotaUnknown,
        Self::Auth,
        Self::Billing,
    ];

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RateLimit => "rate_limit",
            Self::Quota5h => "quota_5h",
            Self::QuotaDaily => "quota_daily",
            Self::QuotaWeekly => "quota_weekly",
            Self::QuotaMonthly => "quota_monthly",
            Self::QuotaUnknown => "quota_unknown",
            Self::Auth => "auth",
            Self::Billing => "billing",
        }
    }

    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.as_str() == value)
    }

    /// Whether the credential itself was refused, so a new one clears it.
    #[must_use]
    pub fn is_credential_problem(self) -> bool {
        matches!(self, Self::Auth | Self::Billing)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_round_trip_and_match_serde() {
        for kind in AccountLimitKind::ALL {
            assert_eq!(AccountLimitKind::parse(kind.as_str()), Some(kind));
            assert_eq!(
                serde_json::to_value(kind).ok(),
                Some(serde_json::json!(kind.as_str()))
            );
        }
        assert_eq!(AccountLimitKind::parse("nope"), None);
    }
}
