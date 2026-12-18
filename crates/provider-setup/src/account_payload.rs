//! An account as the UI gets it. Never holds a secret.

use {
    antre_accounts::{
        AccountLimitKind, AccountView, Credential, Origin, Protection, ResolvedAccount,
    },
    antre_agents::provider_accounts::account_limits_of,
    antre_config::schema::{AccountUnavailable, AutomaticAccount},
    serde::Serialize,
};

use crate::limits::{safe_message, unix_ms};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AccountStatus {
    Ready,
    Limited,
    Disabled,
    Missing,
    Locked,
    Ignored,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LimitPayload {
    pub kind: AccountLimitKind,
    /// Milliseconds since the Unix epoch.
    pub until: i64,
    /// `false` when `until` is only when the account is tried again.
    pub reset_known: bool,
    pub message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccountPayload {
    pub id: String,
    pub slug: String,
    pub label: String,
    pub credential: Credential,
    pub origin: Origin,
    pub reference: Option<String>,
    pub key_hint: Option<String>,
    pub login: Option<String>,
    pub endpoint: Option<String>,
    pub standby: bool,
    pub enabled: bool,
    pub read_only: bool,
    pub protection: Option<Protection>,
    pub status: AccountStatus,
    pub limits: Vec<LimitPayload>,
}

/// The account a provider is called with, on the provider's own row.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccountInUse {
    pub label: String,
    pub origin: Origin,
    pub key_hint: Option<String>,
    pub login: Option<String>,
    pub status: AccountStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub protection: Option<Protection>,
}

/// An account to choose for a conversation.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccountChoicePayload {
    pub id: String,
    pub slug: String,
    pub label: String,
    pub status: AccountStatus,
    pub limits: Vec<LimitPayload>,
}

fn limits(view: &AccountView, account_id: &str) -> Vec<LimitPayload> {
    account_limits_of(account_id)
        .into_iter()
        .map(|limit| LimitPayload {
            kind: limit.kind,
            until: unix_ms(limit.until),
            reset_known: limit.reset_known,
            message: safe_message(view, account_id, &limit.message),
        })
        .collect()
}

fn status(resolved: &ResolvedAccount, limits: &[LimitPayload]) -> AccountStatus {
    match resolved.unavailable {
        Some(AccountUnavailable::Disabled) => AccountStatus::Disabled,
        Some(AccountUnavailable::Missing) => AccountStatus::Missing,
        Some(AccountUnavailable::Locked) => AccountStatus::Locked,
        Some(AccountUnavailable::Ignored) => AccountStatus::Ignored,
        None if limits.is_empty() => AccountStatus::Ready,
        None => AccountStatus::Limited,
    }
}

fn reason(resolved: &ResolvedAccount, limits: &[LimitPayload]) -> Option<String> {
    let account = &resolved.account;
    match resolved.unavailable {
        Some(AccountUnavailable::Disabled) => Some("the account is turned off".into()),
        Some(AccountUnavailable::Missing) if account.credential == Credential::Oauth => {
            Some("log in again".into())
        },
        Some(AccountUnavailable::Missing) => Some(format!(
            "{} has no value",
            account.reference.as_deref().unwrap_or("the key")
        )),
        Some(AccountUnavailable::Locked) => Some("the vault is locked".into()),
        Some(AccountUnavailable::Ignored) => Some(
            "Claude subscription tokens are ignored; set \
             providers.allow_claude_subscription_tokens to use them"
                .into(),
        ),
        None => limits.first().map(|limit| limit.message.clone()),
    }
}

impl AccountPayload {
    pub fn new(view: &AccountView, resolved: &ResolvedAccount) -> Self {
        let account = &resolved.account;
        let limits = limits(view, &account.id);
        Self {
            id: account.id.clone(),
            slug: account.slug.clone(),
            label: account.display_label().to_string(),
            credential: account.credential,
            origin: account.origin,
            reference: account.reference.clone(),
            key_hint: account.key_hint.clone(),
            login: account.login.clone(),
            endpoint: account.endpoint.clone(),
            standby: account.standby,
            enabled: account.enabled,
            read_only: account.read_only(),
            protection: account.protection,
            status: status(resolved, &limits),
            limits,
        }
    }
}

impl AccountChoicePayload {
    pub fn new(view: &AccountView, resolved: &ResolvedAccount) -> Self {
        let limits = limits(view, &resolved.account.id);
        Self {
            id: resolved.account.id.clone(),
            slug: resolved.account.slug.clone(),
            label: resolved.account.display_label().to_string(),
            status: status(resolved, &limits),
            limits,
        }
    }
}

impl AccountInUse {
    /// The account a call to the provider would use now, or the first one
    /// there is when none can be called.
    pub fn of(view: &AccountView, provider: &str, automatic: AutomaticAccount) -> Option<Self> {
        let usable = view.automatic(provider);
        let without_limit = || {
            usable
                .iter()
                .find(|resolved| account_limits_of(&resolved.account.id).is_empty())
        };
        let next = match automatic {
            AutomaticAccount::Rotate => without_limit().or(usable.first()),
            AutomaticAccount::First => usable.first(),
        };
        let resolved = next.copied().or_else(|| view.of(provider).first())?;
        let account = &resolved.account;
        let limits = limits(view, &account.id);
        Some(Self {
            label: account.display_label().to_string(),
            origin: account.origin,
            key_hint: account.key_hint.clone(),
            login: account.login.clone(),
            status: status(resolved, &limits),
            reason: reason(resolved, &limits),
            protection: account.protection,
        })
    }
}
