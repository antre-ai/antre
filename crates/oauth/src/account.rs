//! Several logins to one OAuth provider.
//!
//! The login a provider had before accounts existed is the `default`
//! account and keeps its tokens under the bare provider name, so existing
//! token files read unchanged. Every other account stores them under
//! `<provider>#<account>`.

use std::borrow::Cow;

use {
    base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD},
    secrecy::ExposeSecret,
};

use crate::types::OAuthTokens;

/// Id of the login stored under the bare provider name.
pub const DEFAULT_ACCOUNT_ID: &str = "default";

/// Separates the provider from the account in a storage key. Provider names
/// and generated account ids never contain it.
pub const ACCOUNT_SEPARATOR: char = '#';

/// Where one login's tokens live in the token store.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct TokenKey {
    provider: String,
    /// `None` for the default account.
    account: Option<String>,
}

impl TokenKey {
    /// The provider's default login.
    #[must_use]
    pub fn default_for(provider: impl Into<String>) -> Self {
        Self {
            provider: provider.into(),
            account: None,
        }
    }

    /// One account of `provider`; `None`, an empty id and
    /// [`DEFAULT_ACCOUNT_ID`] all name the default login.
    #[must_use]
    pub fn new(provider: impl Into<String>, account: Option<&str>) -> Self {
        let account = account
            .map(str::trim)
            .filter(|id| !id.is_empty() && *id != DEFAULT_ACCOUNT_ID)
            .map(str::to_string);
        Self {
            provider: provider.into(),
            account,
        }
    }

    /// Read a key as stored in the token file.
    #[must_use]
    pub fn parse(storage_key: &str) -> Self {
        match storage_key.split_once(ACCOUNT_SEPARATOR) {
            Some((provider, account)) => Self::new(provider, Some(account)),
            None => Self::default_for(storage_key),
        }
    }

    #[must_use]
    pub fn provider(&self) -> &str {
        &self.provider
    }

    /// The account id, [`DEFAULT_ACCOUNT_ID`] for the default login.
    #[must_use]
    pub fn account_id(&self) -> &str {
        self.account.as_deref().unwrap_or(DEFAULT_ACCOUNT_ID)
    }

    #[must_use]
    pub fn is_default(&self) -> bool {
        self.account.is_none()
    }

    /// The key in the token file.
    #[must_use]
    pub fn storage_key(&self) -> Cow<'_, str> {
        match &self.account {
            None => Cow::Borrowed(&self.provider),
            Some(account) => Cow::Owned(format!("{}{ACCOUNT_SEPARATOR}{account}", self.provider)),
        }
    }

    /// The same account under another namespace, for data a provider caches
    /// per login (GitHub Copilot's short-lived API token).
    #[must_use]
    pub fn sibling(&self, namespace: &str) -> Self {
        Self {
            provider: namespace.to_string(),
            account: self.account.clone(),
        }
    }
}

impl std::fmt::Display for TokenKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.storage_key())
    }
}

fn jwt_claims(jwt: &str) -> Option<serde_json::Value> {
    let payload = jwt.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn claim_str<'a>(claims: &'a serde_json::Value, path: &[&str]) -> Option<&'a str> {
    path.iter()
        .try_fold(claims, |value, name| value.get(name))?
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// Who a login belongs to (an email or a user name), read from the claims of
/// the ID token or a JWT access token. Signatures are not checked: the value
/// is only shown to tell accounts apart.
#[must_use]
pub fn login_hint(tokens: &OAuthTokens) -> Option<String> {
    let candidates = [
        tokens
            .id_token
            .as_ref()
            .map(|t| t.expose_secret().to_owned()),
        Some(tokens.access_token.expose_secret().to_owned()),
    ];
    let paths: [&[&str]; 5] = [
        &["email"],
        &["https://api.openai.com/profile", "email"],
        &["preferred_username"],
        &["user_name"],
        &["name"],
    ];
    candidates
        .into_iter()
        .flatten()
        .filter_map(|jwt| jwt_claims(&jwt))
        .find_map(|claims| {
            paths
                .iter()
                .find_map(|path| claim_str(&claims, path).map(str::to_string))
        })
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, secrecy::SecretString};

    fn jwt(claims: serde_json::Value) -> String {
        let body = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).unwrap());
        format!("e30.{body}.sig")
    }

    fn tokens(access: &str, id: Option<String>) -> OAuthTokens {
        OAuthTokens {
            access_token: SecretString::from(access.to_string()),
            refresh_token: None,
            id_token: id.map(SecretString::from),
            account_id: None,
            expires_at: None,
        }
    }

    #[test]
    fn default_account_keeps_the_bare_provider_key() {
        for key in [
            TokenKey::default_for("openai-codex"),
            TokenKey::new("openai-codex", None),
            TokenKey::new("openai-codex", Some("default")),
            TokenKey::new("openai-codex", Some("  ")),
        ] {
            assert!(key.is_default());
            assert_eq!(key.storage_key(), "openai-codex");
            assert_eq!(key.account_id(), DEFAULT_ACCOUNT_ID);
        }
    }

    #[test]
    fn other_accounts_get_their_own_key() {
        let key = TokenKey::new("kimi-code", Some("work"));
        assert_eq!(key.storage_key(), "kimi-code#work");
        assert_eq!(key.account_id(), "work");
        assert_eq!(key.provider(), "kimi-code");
        assert_eq!(TokenKey::parse("kimi-code#work"), key);
        assert_eq!(
            TokenKey::parse("kimi-code"),
            TokenKey::default_for("kimi-code")
        );
        assert_eq!(key.to_string(), "kimi-code#work");
    }

    #[test]
    fn sibling_keeps_the_account() {
        let key = TokenKey::new("github-copilot", Some("perso"));
        assert_eq!(
            key.sibling("github-copilot-api").storage_key(),
            "github-copilot-api#perso"
        );
        assert_eq!(
            TokenKey::default_for("github-copilot")
                .sibling("github-copilot-api")
                .storage_key(),
            "github-copilot-api"
        );
    }

    #[test]
    fn login_hint_reads_the_id_token_first() {
        let id = jwt(serde_json::json!({ "email": "ada@example.com" }));
        let access = jwt(serde_json::json!({ "preferred_username": "other" }));
        assert_eq!(
            login_hint(&tokens(&access, Some(id))).as_deref(),
            Some("ada@example.com")
        );
        assert_eq!(login_hint(&tokens(&access, None)).as_deref(), Some("other"));
    }

    #[test]
    fn login_hint_reads_the_openai_profile_claim() {
        let access = jwt(serde_json::json!({
            "https://api.openai.com/profile": { "email": "bob@example.com" }
        }));
        assert_eq!(
            login_hint(&tokens(&access, None)).as_deref(),
            Some("bob@example.com")
        );
    }

    #[test]
    fn login_hint_is_none_for_opaque_tokens() {
        assert!(login_hint(&tokens("gho_opaque", None)).is_none());
        let empty = jwt(serde_json::json!({ "email": "  " }));
        assert!(login_hint(&tokens(&empty, None)).is_none());
    }
}
