//! Import credentials from Hermes `.env` file.
//!
//! Parses well-known API key environment variables and maps them to
//! Antre provider names.

use {
    antre_accounts::{AccountStore, NewAccount},
    antre_import_core::report::{CategoryReport, ImportCategory, ImportStatus},
    secrecy::SecretString,
    tracing::debug,
};

use crate::detect::HermesDetection;

/// A discovered credential from Hermes.
#[derive(Debug, Clone, serde::Serialize)]
pub struct DiscoveredCredential {
    pub env_var: String,
    pub provider: String,
}

/// Well-known environment variable to provider mappings.
const CREDENTIAL_MAPPINGS: &[(&str, &str)] = &[
    ("OPENAI_API_KEY", "openai"),
    ("ANTHROPIC_API_KEY", "anthropic"),
    ("OPENROUTER_API_KEY", "openrouter"),
    ("GEMINI_API_KEY", "gemini"),
    ("GOOGLE_API_KEY", "gemini"),
    ("GROQ_API_KEY", "groq"),
    ("XAI_API_KEY", "xai"),
    ("MISTRAL_API_KEY", "mistral"),
    ("DEEPSEEK_API_KEY", "deepseek"),
];

/// Parse a `.env` file into key-value pairs.
fn parse_env(content: &str) -> Vec<(String, String)> {
    content
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                return None;
            }
            let (key, value) = line.split_once('=')?;
            let key = key.trim().to_string();
            let value = value
                .trim()
                .trim_matches('"')
                .trim_matches('\'')
                .to_string();
            if key.is_empty() || value.is_empty() {
                return None;
            }
            Some((key, value))
        })
        .collect()
}

/// Discover credentials from the Hermes `.env` file.
pub fn discover_credentials(detection: &HermesDetection) -> Vec<DiscoveredCredential> {
    let Some(ref env_path) = detection.env_path else {
        return Vec::new();
    };

    let Ok(content) = std::fs::read_to_string(env_path) else {
        return Vec::new();
    };

    let env_vars = parse_env(&content);
    let mut found = Vec::new();

    for (env_var, provider) in CREDENTIAL_MAPPINGS {
        if env_vars.iter().any(|(k, _)| k == env_var) {
            found.push(DiscoveredCredential {
                env_var: (*env_var).to_string(),
                provider: (*provider).to_string(),
            });
        }
    }

    found
}

/// Import credentials from Hermes `.env` as provider accounts.
///
/// Skips providers that already have an account. Hermes's file is only read.
pub async fn import_credentials(
    detection: &HermesDetection,
    accounts: &AccountStore,
) -> CategoryReport {
    let Some(ref env_path) = detection.env_path else {
        return CategoryReport::skipped(ImportCategory::Providers);
    };

    let Ok(content) = std::fs::read_to_string(env_path) else {
        return CategoryReport::failed(
            ImportCategory::Providers,
            "failed to read .env file".to_string(),
        );
    };

    let env_vars = parse_env(&content);
    let mut report = CategoryReport::skipped(ImportCategory::Providers);

    for (env_var, provider) in CREDENTIAL_MAPPINGS {
        let Some(value) = env_vars.iter().find(|(k, _)| k == env_var).map(|(_, v)| v) else {
            continue;
        };

        if !accounts.view().of(provider).is_empty() {
            debug!(
                provider,
                env_var, "provider already has an account, skipping"
            );
            report.items_skipped += 1;
            continue;
        }

        debug!(provider, env_var, "importing credential from .env");
        let added = accounts
            .add_account(provider, NewAccount {
                key: Some(SecretString::from(value.clone())),
                ..NewAccount::default()
            })
            .await;
        match added {
            Ok(_) => report.items_imported += 1,
            Err(antre_accounts::Error::VaultLocked) => {
                report.errors.push(
                    "the vault is locked, so keys cannot be stored: unlock it in \
                     Settings › Encryption, then import again"
                        .to_string(),
                );
                break;
            },
            Err(error) => report.errors.push(format!("{provider}: {error}")),
        }
    }

    report.status = match (report.items_imported, report.errors.is_empty()) {
        (0, true) => ImportStatus::Skipped,
        (0, false) => ImportStatus::Failed,
        (_, true) => ImportStatus::Success,
        (_, false) => ImportStatus::Partial,
    };
    report
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, secrecy::ExposeSecret, std::path::Path};

    fn make_detection(home: &Path) -> HermesDetection {
        HermesDetection {
            home_dir: home.to_path_buf(),
            config_path: None,
            env_path: None,
            skills_dir: None,
            soul_path: None,
            agents_path: None,
            memory_path: None,
            user_path: None,
            has_data: true,
        }
    }

    #[test]
    fn parse_env_basic() {
        let content = r#"
OPENAI_API_KEY=sk-123
ANTHROPIC_API_KEY="sk-ant-456"
# Comment
EMPTY_VAR=

GROQ_API_KEY='gsk-789'
"#;
        let pairs = parse_env(content);
        assert_eq!(pairs.len(), 3);
        assert_eq!(
            pairs[0],
            ("OPENAI_API_KEY".to_string(), "sk-123".to_string())
        );
        assert_eq!(
            pairs[1],
            ("ANTHROPIC_API_KEY".to_string(), "sk-ant-456".to_string())
        );
        assert_eq!(
            pairs[2],
            ("GROQ_API_KEY".to_string(), "gsk-789".to_string())
        );
    }

    #[test]
    fn discover_credentials_finds_keys() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join(".hermes");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(
            home.join(".env"),
            "OPENAI_API_KEY=sk-test\nANTHROPIC_API_KEY=sk-ant\nUNKNOWN_KEY=abc\n",
        )
        .unwrap();

        let mut detection = make_detection(&home);
        detection.env_path = Some(home.join(".env"));

        let creds = discover_credentials(&detection);
        assert_eq!(creds.len(), 2);
        assert_eq!(creds[0].provider, "openai");
        assert_eq!(creds[1].provider, "anthropic");
    }

    async fn store(dir: &Path) -> AccountStore {
        let pool = sqlx::SqlitePool::connect(&format!(
            "sqlite:{}?mode=rwc",
            dir.join("antre.db").display()
        ))
        .await
        .unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        AccountStore::open(pool, None, false).await.unwrap()
    }

    fn with_env(dir: &Path, content: &str) -> HermesDetection {
        let home = dir.join(".hermes");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".env"), content).unwrap();
        let mut detection = make_detection(&home);
        detection.env_path = Some(home.join(".env"));
        detection
    }

    #[tokio::test]
    async fn import_credentials_adds_accounts() {
        let tmp = tempfile::tempdir().unwrap();
        let detection = with_env(
            tmp.path(),
            "OPENAI_API_KEY=sk-test-123\nGOOGLE_API_KEY=google-key\n",
        );
        let accounts = store(tmp.path()).await;

        let report = import_credentials(&detection, &accounts).await;
        assert_eq!(report.status, ImportStatus::Success);
        assert_eq!(report.items_imported, 2);

        let view = accounts.view();
        let key = view.of("openai")[0].key().unwrap();
        assert_eq!(key.expose_secret(), "sk-test-123");
        assert_eq!(view.of("gemini").len(), 1);
    }

    #[tokio::test]
    async fn import_credentials_skips_existing() {
        let tmp = tempfile::tempdir().unwrap();
        let detection = with_env(tmp.path(), "OPENAI_API_KEY=sk-new\n");
        let accounts = store(tmp.path()).await;
        import_credentials(&with_env(tmp.path(), "OPENAI_API_KEY=sk-old"), &accounts).await;
        std::fs::write(tmp.path().join(".hermes/.env"), "OPENAI_API_KEY=sk-new\n").unwrap();

        let report = import_credentials(&detection, &accounts).await;
        assert_eq!(report.status, ImportStatus::Skipped);
        assert_eq!(report.items_skipped, 1);
        let view = accounts.view();
        assert_eq!(view.of("openai").len(), 1);
        assert_eq!(
            view.of("openai")[0].key().unwrap().expose_secret(),
            "sk-old"
        );
    }

    struct LockedVault;

    #[async_trait::async_trait]
    impl antre_accounts::SecretVault for LockedVault {
        async fn is_unsealed(&self) -> bool {
            false
        }

        async fn encrypt(&self, _: &str, _: &str) -> antre_accounts::Result<String> {
            Err(antre_accounts::Error::VaultLocked)
        }

        async fn decrypt(&self, _: &str, _: &str) -> antre_accounts::Result<SecretString> {
            Err(antre_accounts::Error::VaultLocked)
        }
    }

    #[tokio::test]
    async fn a_locked_vault_is_reported_once() {
        let tmp = tempfile::tempdir().unwrap();
        let detection = with_env(tmp.path(), "OPENAI_API_KEY=a\nGROQ_API_KEY=b\n");
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        antre_accounts::run_migrations(&pool).await.unwrap();
        let accounts = AccountStore::open(pool, Some(std::sync::Arc::new(LockedVault)), true)
            .await
            .unwrap();

        let report = import_credentials(&detection, &accounts).await;
        assert_eq!(report.status, ImportStatus::Failed);
        assert_eq!(report.errors.len(), 1);
        assert!(report.errors[0].contains("unlock it"));
    }

    #[tokio::test]
    async fn import_credentials_no_env_file() {
        let tmp = tempfile::tempdir().unwrap();
        let detection = make_detection(tmp.path());
        let report = import_credentials(&detection, &store(tmp.path()).await).await;
        assert_eq!(report.status, ImportStatus::Skipped);
    }
}
