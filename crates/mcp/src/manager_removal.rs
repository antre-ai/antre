//! Removal of a server, with the login that Antre saved for it.

use std::{collections::BTreeSet, sync::Arc};

use secrecy::ExposeSecret;

use {
    antre_oauth::{RegistrationStore, TokenStore},
    tracing::instrument,
};

use crate::{
    auth::{McpOAuthProvider, token_store_key},
    client_slot::ClientSlot,
    error::{Context, Error, Result},
    manager::{McpManager, McpManagerInner},
    registry::McpServerConfig,
    remote::ResolvedRemoteConfig,
};

/// Where the logins to remote servers are saved.
#[derive(Debug, Clone, Default)]
pub struct SignInStores {
    /// Access and refresh tokens, by server name.
    pub tokens: TokenStore,
    /// Registrations of Antre as an OAuth client, by server URL.
    pub registrations: RegistrationStore,
}

impl SignInStores {
    pub(crate) fn provider(&self, name: &str, url: &str) -> McpOAuthProvider {
        McpOAuthProvider::with_stores(name, url, self.tokens.clone(), self.registrations.clone())
    }

    /// Delete the login of a server, as much of it as possible.
    fn forget(&self, name: &str, urls: &BTreeSet<String>) -> Result<()> {
        let tokens = self.tokens.delete(&token_store_key(name));
        let registrations = urls
            .iter()
            .map(|url| self.registrations.delete(url))
            .collect::<Vec<_>>();
        std::iter::once(tokens)
            .chain(registrations)
            .collect::<antre_oauth::Result<()>>()
            .with_context(|| format!("the saved login of MCP server '{name}' was not deleted"))
    }
}

/// What a removal did.
#[must_use]
#[derive(Debug)]
pub struct RemovedServer {
    /// Whether a server had this name.
    pub removed: bool,
    /// Why the saved login is still on the disk, if it is.
    pub sign_in_kept: Option<Error>,
}

impl McpManagerInner {
    /// Forget the connection of a server. A start that is under way gives up when
    /// it ends. The caller shuts the connection down, without the lock.
    pub(crate) fn disconnect(&mut self, name: &str) -> Option<Arc<ClientSlot>> {
        self.tools.remove(name);
        self.start_errors.remove(name);
        self.clients.remove(name)
    }

    /// The slot for a start of the server. It stays the same across restarts, so
    /// that retained tool bridges can follow the replacement connection.
    pub(crate) fn slot_to_start(&mut self, name: &str) -> Arc<ClientSlot> {
        self.tools.remove(name);
        self.start_errors.remove(name);
        Arc::clone(
            self.clients
                .entry(name.to_string())
                .or_insert_with(|| Arc::new(ClientSlot::empty())),
        )
    }

    fn request_url(&self, config: &McpServerConfig) -> Option<String> {
        ResolvedRemoteConfig::from_server_config(config, &self.env_overrides)
            .ok()
            .map(|remote| remote.request_url().to_string())
    }
}

impl McpManager {
    /// Save the logins somewhere else than in the configuration folder.
    #[must_use]
    pub fn with_sign_in_stores(mut self, stores: SignInStores) -> Self {
        self.sign_ins = stores;
        self
    }

    /// Stop a server, remove it from the registry and delete its saved login.
    ///
    /// The login is found by the name of the server, so one that stays would be
    /// used by the next server of that name. A client registration is found by
    /// URL, and is kept as long as another server has the same one.
    #[instrument(skip(self))]
    pub async fn remove_server(&self, name: &str) -> Result<RemovedServer> {
        let stopped = self.inner.write().await.disconnect(name);
        Self::shut_down(stopped.as_ref()).await;

        let mut inner = self.inner.write().await;
        let configured_url = inner
            .registry
            .get(name)
            .and_then(|config| inner.request_url(config));
        let removed = inner.registry.remove(name)?;
        if !removed && inner.managed.contains_key(name) {
            return Ok(RemovedServer {
                removed,
                sign_in_kept: None,
            });
        }

        // The server may have been started again since it was stopped.
        let restarted = inner.disconnect(name);
        for slot in stopped.iter().chain(&restarted) {
            slot.retire_sign_in();
        }
        let used_url = inner
            .auth_providers
            .remove(name)
            .and_then(|provider| provider.retire())
            .map(|url| url.expose_secret().to_string());
        let mut urls = BTreeSet::from_iter(configured_url.into_iter().chain(used_url));
        for config in inner
            .registry
            .servers
            .values()
            .chain(inner.managed.values())
        {
            if let Some(url) = inner.request_url(config) {
                urls.remove(&url);
            }
        }
        let sign_in_kept = self.sign_ins.forget(name, &urls).err();
        drop(inner);
        Self::shut_down(restarted.as_ref()).await;
        Ok(RemovedServer {
            removed,
            sign_in_kept,
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::{collections::HashMap, path::Path};

    use {
        antre_oauth::{OAuthTokens, StoredRegistration},
        secrecy::SecretString,
        url::Url,
    };

    use {
        super::*,
        crate::registry::{McpOAuthConfig, McpRegistry, TransportType},
    };

    const URL: &str = "https://mcp.example.com/mcp";

    struct Setup {
        _dir: tempfile::TempDir,
        stores: SignInStores,
        manager: McpManager,
    }

    impl Setup {
        /// A manager for servers that are configured, but not started.
        fn new(servers: &[(&str, McpServerConfig)]) -> Self {
            let dir = tempfile::tempdir().unwrap();
            let stores = stores_in(dir.path());
            let mut registry = McpRegistry::load(&dir.path().join("mcp-servers.toml")).unwrap();
            for (name, config) in servers {
                registry.add((*name).into(), config.clone()).unwrap();
            }
            Self {
                manager: McpManager::new(registry).with_sign_in_stores(stores.clone()),
                stores,
                _dir: dir,
            }
        }

        fn log_in(&self, name: &str, url: &str) {
            self.stores
                .tokens
                .save(&token_store_key(name), &tokens())
                .unwrap();
            self.stores
                .registrations
                .save(url, &registration(url))
                .unwrap();
        }

        fn has_tokens(&self, name: &str) -> bool {
            self.stores.tokens.load(&token_store_key(name)).is_some()
        }

        fn is_registered(&self, url: &str) -> bool {
            self.stores.registrations.load(url).is_some()
        }

        async fn remove(&self, name: &str) -> RemovedServer {
            self.manager.remove_server(name).await.unwrap()
        }
    }

    fn stores_in(dir: &Path) -> SignInStores {
        SignInStores {
            tokens: TokenStore::with_path(dir.join("oauth_tokens.json")),
            registrations: RegistrationStore::with_path(dir.join("registrations.json")),
        }
    }

    fn tokens() -> OAuthTokens {
        OAuthTokens {
            access_token: SecretString::from("access"),
            refresh_token: Some(SecretString::from("refresh")),
            id_token: None,
            account_id: None,
            expires_at: None,
        }
    }

    fn registration(url: &str) -> StoredRegistration {
        StoredRegistration {
            client_id: "antre".into(),
            client_secret: None,
            authorization_endpoint: "https://auth.example.com/authorize".into(),
            token_endpoint: "https://auth.example.com/token".into(),
            resource: url.into(),
            registered_at: 0,
        }
    }

    fn remote(url: &str) -> McpServerConfig {
        McpServerConfig {
            transport: TransportType::StreamableHttp,
            url: Some(SecretString::from(url)),
            ..Default::default()
        }
    }

    #[tokio::test]
    async fn the_login_goes_with_the_server_and_no_other() {
        let other_url = "https://other.example.com/mcp";
        let setup = Setup::new(&[("notes", remote(URL)), ("other", remote(other_url))]);
        setup.log_in("notes", URL);
        setup.log_in("other", other_url);
        setup.stores.tokens.save("notes", &tokens()).unwrap();

        let result = setup.remove("notes").await;

        assert!(result.removed);
        assert!(result.sign_in_kept.is_none());
        assert!(!setup.has_tokens("notes"));
        assert!(!setup.is_registered(URL));
        assert!(setup.has_tokens("other"));
        assert!(setup.is_registered(other_url));
        assert!(
            setup.stores.tokens.load("notes").is_some(),
            "the login of a provider with the same name is not the one of the server"
        );
    }

    #[tokio::test]
    async fn a_new_server_with_the_same_name_is_not_logged_in() {
        let setup = Setup::new(&[("notes", remote(URL))]);
        setup.log_in("notes", URL);
        let access_token = async || {
            let config = ResolvedRemoteConfig::from_server_config(&remote(URL), &HashMap::new());
            setup
                .manager
                .build_auth_provider("notes", &config.unwrap(), None)
                .access_token()
                .await
                .unwrap()
        };
        assert!(access_token().await.is_some());

        assert!(setup.remove("notes").await.removed);
        setup
            .manager
            .add_server("notes".into(), remote(URL), false)
            .await
            .unwrap();

        assert!(access_token().await.is_none());
    }

    #[tokio::test]
    async fn a_registration_shared_with_another_server_is_kept_until_the_last_one() {
        let setup = Setup::new(&[("work", remote(URL)), ("home", remote(URL))]);
        setup.log_in("work", URL);
        setup.log_in("home", URL);

        assert!(setup.remove("work").await.sign_in_kept.is_none());
        assert!(!setup.has_tokens("work"));
        assert!(setup.has_tokens("home"));
        assert!(setup.is_registered(URL));

        assert!(setup.remove("home").await.sign_in_kept.is_none());
        assert!(!setup.is_registered(URL));
    }

    #[tokio::test]
    async fn the_url_of_the_registration_is_the_one_after_substitution() {
        let setup = Setup::new(&[("notes", remote("https://${NOTES_HOST}/mcp"))]);
        setup
            .manager
            .set_env_overrides(HashMap::from([(
                "NOTES_HOST".into(),
                "mcp.example.com".into(),
            )]))
            .await;
        setup.log_in("notes", URL);

        assert!(setup.remove("notes").await.sign_in_kept.is_none());
        assert!(!setup.is_registered(URL));
    }

    #[tokio::test]
    async fn strange_names_only_lose_their_own_login() {
        for name in ["../other", "été 📱", "mcp:other", "a\"b\\c", ""] {
            let setup = Setup::new(&[(name, remote(URL))]);
            setup.log_in(name, URL);
            setup.log_in("other", "https://other.example.com/mcp");

            let result = setup.remove(name).await;

            assert!(result.removed && result.sign_in_kept.is_none(), "{name:?}");
            assert!(!setup.has_tokens(name), "{name:?}");
            assert!(setup.has_tokens("other"), "{name:?}");
        }
    }

    #[tokio::test]
    async fn a_login_that_cannot_be_deleted_is_reported_and_does_not_block() {
        let setup = Setup::new(&[("notes", remote(URL))]);
        setup.log_in("notes", URL);
        let not_a_file = tempfile::tempdir().unwrap();
        let manager = setup.manager.with_sign_in_stores(SignInStores {
            tokens: TokenStore::with_path(not_a_file.path().into()),
            registrations: setup.stores.registrations.clone(),
        });

        let result = manager.remove_server("notes").await.unwrap();

        assert!(result.removed);
        assert!(result.sign_in_kept.unwrap().to_string().contains("notes"));
        assert!(manager.registry_snapshot().await.get("notes").is_none());
        assert!(
            setup.stores.registrations.load(URL).is_none(),
            "the rest of the login is deleted"
        );
    }

    #[tokio::test]
    async fn a_server_without_a_login_is_just_removed() {
        let local = McpServerConfig {
            command: "true".into(),
            ..Default::default()
        };
        let setup = Setup::new(&[("local", local)]);

        let local = setup.remove("local").await;
        let unknown = setup.remove("unknown").await;

        assert!(local.removed && local.sign_in_kept.is_none());
        assert!(!unknown.removed && unknown.sign_in_kept.is_none());
    }

    #[tokio::test]
    async fn the_login_of_a_server_of_a_plugin_is_not_for_the_user_to_remove() {
        let setup = Setup::new(&[]);
        setup
            .manager
            .inner
            .write()
            .await
            .managed
            .insert("plugin_notes".into(), remote(URL));
        setup.log_in("plugin_notes", URL);

        assert!(!setup.remove("plugin_notes").await.removed);
        assert!(setup.has_tokens("plugin_notes"));
        assert!(setup.is_registered(URL));
    }

    /// The first start of a server refreshes a login that has expired before
    /// anything else knows about it.
    #[tokio::test]
    async fn a_refresh_by_a_start_under_way_saves_nothing_after_the_removal() {
        let mut auth_server = mockito::Server::new_async().await;
        let (asked, is_asked) = std::sync::mpsc::channel();
        let (answer, is_answered) = std::sync::mpsc::channel::<()>();
        let is_answered = std::sync::Mutex::new(is_answered);
        let refresh = auth_server
            .mock("POST", "/token")
            .with_header("content-type", "application/json")
            .with_chunked_body(move |body| {
                asked.send(()).map_err(std::io::Error::other)?;
                let _ = is_answered.lock().unwrap().recv();
                body.write_all(br#"{"access_token":"late","token_type":"Bearer"}"#)
            })
            .create_async()
            .await;
        let config = McpServerConfig {
            oauth: Some(McpOAuthConfig {
                client_id: "antre".into(),
                client_secret: None,
                auth_url: format!("{}/authorize", auth_server.url()),
                token_url: format!("{}/token", auth_server.url()),
                scopes: Vec::new(),
            }),
            ..remote("http://127.0.0.1:1/mcp")
        };
        let setup = Setup::new(&[("notes", config.clone())]);
        let expired = OAuthTokens {
            expires_at: Some(1),
            ..tokens()
        };
        let key = token_store_key("notes");
        setup.stores.tokens.save(&key, &expired).unwrap();

        let (started, ()) = tokio::join!(setup.manager.start_server("notes", &config), async {
            tokio::task::spawn_blocking(move || is_asked.recv())
                .await
                .unwrap()
                .unwrap();
            assert!(setup.remove("notes").await.removed);
            answer.send(()).unwrap();
        });

        assert!(started.is_err());
        refresh.assert_async().await;
        assert!(!setup.has_tokens("notes"));
    }

    #[tokio::test]
    async fn a_login_chosen_after_the_removal_is_retired_at_once() {
        let setup = Setup::new(&[]);
        let slot = ClientSlot::empty();
        slot.retire_sign_in();
        let config =
            ResolvedRemoteConfig::from_server_config(&remote(URL), &HashMap::new()).unwrap();
        let expired = OAuthTokens {
            expires_at: Some(1),
            ..tokens()
        };
        setup
            .stores
            .tokens
            .save(&token_store_key("notes"), &expired)
            .unwrap();
        let provider = Arc::new(setup.stores.provider("notes", config.request_url()));
        let shared: crate::auth::SharedAuthProvider = provider;

        slot.use_sign_in(&shared);

        assert!(
            shared
                .start_oauth("http://localhost/callback", None)
                .await
                .is_err()
        );
    }

    /// The servers start one after the other, from a list made at the beginning.
    #[tokio::test]
    async fn a_server_removed_before_its_turn_does_not_start() {
        let local = McpServerConfig {
            command: "true".into(),
            ..Default::default()
        };
        let setup = Setup::new(&[("local", local.clone())]);
        assert!(setup.remove("local").await.removed);

        let started = setup.manager.start_server("local", &local).await;

        assert!(started.unwrap_err().to_string().contains("not found"));
        assert!(setup.manager.inner.read().await.clients.is_empty());
    }

    #[tokio::test]
    async fn a_start_under_way_does_not_bring_the_login_back() {
        let setup = Setup::new(&[("notes", remote(URL))]);
        let slot = Arc::new(ClientSlot::empty());
        setup
            .manager
            .inner
            .write()
            .await
            .clients
            .insert("notes".into(), Arc::clone(&slot));
        let config =
            ResolvedRemoteConfig::from_server_config(&remote(URL), &HashMap::new()).unwrap();
        let provider = setup.manager.build_auth_provider("notes", &config, None);
        let is_kept = async || {
            let inner = setup.manager.inner.read().await;
            inner.auth_providers.contains_key("notes")
        };

        setup
            .manager
            .keep_auth_provider("notes", &slot, &provider)
            .await;
        assert!(is_kept().await);

        assert!(setup.remove("notes").await.removed);
        setup
            .manager
            .keep_auth_provider("notes", &slot, &provider)
            .await;
        assert!(!is_kept().await);
    }

    /// The browser can come back, or a refresh can end, after the removal.
    #[tokio::test]
    async fn a_login_under_way_saves_nothing_after_the_removal() {
        let mut auth_server = mockito::Server::new_async().await;
        let exchange = auth_server
            .mock("POST", "/token")
            .with_header("content-type", "application/json")
            .with_body(r#"{"access_token":"late","token_type":"Bearer"}"#)
            .create_async()
            .await;
        let config = McpServerConfig {
            oauth: Some(McpOAuthConfig {
                client_id: "antre".into(),
                client_secret: None,
                auth_url: format!("{}/authorize", auth_server.url()),
                token_url: format!("{}/token", auth_server.url()),
                scopes: Vec::new(),
            }),
            ..remote(URL)
        };
        let setup = Setup::new(&[("notes", config)]);
        let login = setup
            .manager
            .oauth_start_server("notes", "http://localhost/callback")
            .await
            .unwrap();
        let state = Url::parse(&login)
            .unwrap()
            .query_pairs()
            .find_map(|(key, value)| (key == "state").then(|| value.into_owned()))
            .unwrap();
        let provider = Arc::clone(&setup.manager.inner.read().await.auth_providers["notes"]);

        assert!(setup.remove("notes").await.removed);

        assert!(provider.complete_oauth(&state, "code").await.is_err());
        exchange.assert_async().await;
        assert!(!setup.has_tokens("notes"));
        assert!(
            setup
                .manager
                .oauth_complete_callback(&state, "code")
                .await
                .is_err()
        );
    }
}
