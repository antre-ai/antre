//! What the tables hold, as types.

use {
    antre_config::schema::{AutomaticAccount, WireApi},
    serde::{Deserialize, Serialize},
};

use crate::error::{Error, Result};

macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($(#[$vmeta:meta])* $variant:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
        pub enum $name {
            $($(#[$vmeta])* #[serde(rename = $text)] $variant),+
        }

        impl $name {
            #[must_use]
            pub fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text),+ }
            }
        }

        impl std::str::FromStr for $name {
            type Err = Error;

            fn from_str(value: &str) -> Result<Self> {
                match value {
                    $($text => Ok(Self::$variant),)+
                    other => Err(Error::Corrupt(format!(
                        concat!(stringify!($name), " {:?}"),
                        other
                    ))),
                }
            }
        }
    };
}

text_enum!(
    /// What an account proves itself with.
    Credential {
        ApiKey => "api_key",
        /// A Claude subscription token (`claude setup-token`).
        SetupToken => "setup_token",
        Oauth => "oauth",
        /// A server that asks for nothing, at the account's own endpoint.
        None => "none",
    }
);

text_enum!(
    /// Where an account is declared. Only `Ui` ones can be changed by Antre.
    Origin {
        Ui => "ui",
        Config => "config",
        Env => "env",
        /// A login file of another tool, read with the user's consent.
        External => "external",
    }
);

text_enum!(
    /// How a stored secret is written.
    Protection {
        Plain => "plain",
        Vault => "vault",
    }
);

/// One way to call a provider. Holds no secret: safe to list, log and send.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub provider: String,
    pub slug: String,
    pub label: Option<String>,
    pub credential: Credential,
    pub origin: Origin,
    pub position: i64,
    /// Used by Automatic only when the provider has no usable regular one.
    pub standby: bool,
    pub enabled: bool,
    pub endpoint: Option<String>,
    /// Who an OAuth login belongs to, when known.
    pub login: Option<String>,
    /// Last characters of the key.
    pub key_hint: Option<String>,
    /// Where the credential is read, for accounts Antre does not store.
    pub reference: Option<String>,
    /// How the stored secret is written; `None` when Antre stores none.
    pub protection: Option<Protection>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl Account {
    /// The name people see.
    #[must_use]
    pub fn display_label(&self) -> &str {
        self.label.as_deref().unwrap_or(&self.slug)
    }

    /// Whether the account is declared outside Antre and cannot be changed
    /// here.
    #[must_use]
    pub fn read_only(&self) -> bool {
        self.origin != Origin::Ui
    }
}

/// UI settings of a provider. A value in `antre.toml` wins over these.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderSettings {
    pub id: String,
    pub display_name: Option<String>,
    pub endpoint: Option<String>,
    pub wire_api: Option<WireApi>,
    pub automatic: AutomaticAccount,
    pub enabled: bool,
    /// Declared by the UI rather than known to Antre or set in a file.
    pub added_in_ui: bool,
    /// Preferred models, best first.
    pub models: Vec<String>,
}

pub(crate) const CUSTOM_PREFIX: &str = "custom-";

/// A kebab-case serde enum as its text, so the two never drift apart.
pub(crate) fn to_text<T: Serialize>(value: &T) -> Result<String> {
    match serde_json::to_value(value)? {
        serde_json::Value::String(text) => Ok(text),
        other => Err(Error::Corrupt(other.to_string())),
    }
}

pub(crate) fn from_text<T: serde::de::DeserializeOwned>(text: String) -> Result<T> {
    Ok(serde_json::from_value(serde_json::Value::String(text))?)
}
