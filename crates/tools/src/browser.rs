//! Browser automation tool for LLM agents.
//!
//! This tool provides full browser automation capabilities including:
//! - Navigation with JavaScript execution
//! - Screenshots of pages
//! - DOM snapshots with numbered element references
//! - Clicking, typing, scrolling on elements
//! - JavaScript evaluation

use {
    crate::{
        browser_takeover::{BrowserTakeover, TakeoverGuard},
        sandbox::SandboxRouter,
    },
    antre_agents::tool_registry::AgentTool,
    antre_browser::{BrowserManager, BrowserRequest},
    async_trait::async_trait,
    std::{borrow::Cow, collections::HashMap, sync::Arc, time::Duration},
    tokio::sync::{OnceCell, RwLock},
    tracing::debug,
};

use crate::error::Error;

/// Browser automation tool for interacting with web pages.
///
/// Unlike `web_fetch` which just retrieves page content, this tool allows
/// full browser interaction: clicking buttons, filling forms, taking
/// screenshots, and executing JavaScript.
///
/// This tool automatically tracks and reuses browser session IDs. When
/// the LLM doesn't provide a session_id (or provides empty string), the
/// tool will reuse the most recently created browser session for the current
/// chat session. This prevents pool exhaustion without leaking browser state
/// across unrelated chats.
pub struct BrowserTool {
    config: antre_browser::BrowserConfig,
    manager: Arc<OnceCell<Arc<BrowserManager>>>,
    sandbox_router: Option<Arc<SandboxRouter>>,
    /// Track the most recent browser session ID per chat/session context.
    /// This prevents pool exhaustion when the LLM forgets to pass session_id,
    /// without reusing a stale browser across different chats.
    /// Bounded to [`MAX_TRACKED_SESSIONS`] to prevent unbounded growth when
    /// chats end without an explicit browser close action.
    session_ids: Arc<RwLock<HashMap<String, String>>>,
    takeover: Arc<BrowserTakeover>,
    /// How long an action waits for the user to hand the browser back.
    takeover_wait: Duration,
}

/// What the agent reads when the user kept control past the wait.
const PAUSED_MESSAGE: &str = "The user has taken control of this chat's browser in the Browser \
     pane, so browser actions are paused. Do not retry right away or reach the page another \
     way: tell the user what you were about to do and wait until they hand control back \
     (\"Hand back\" in the pane), then retry this action.";

/// The agent's browsers as other parts of the app see them (the web UI's
/// live Browser pane): the same pool and the same chat-session mapping as
/// the tool, so the pane shows exactly the page the agent works on.
#[derive(Clone)]
pub struct AgentBrowsers {
    manager: Arc<OnceCell<Arc<BrowserManager>>>,
    session_ids: Arc<RwLock<HashMap<String, String>>>,
    takeover: Arc<BrowserTakeover>,
}

impl AgentBrowsers {
    /// Pause the agent's browser actions for `session_key` until the guard
    /// is dropped.
    #[must_use]
    pub fn take_control(&self, session_key: &str) -> TakeoverGuard {
        self.takeover.take(session_key)
    }

    #[must_use]
    pub fn is_controlled(&self, session_key: &str) -> bool {
        self.takeover.is_held(session_key)
    }

    /// The page the agent's browser shows for a chat session, if it has one.
    pub async fn page(&self, session_key: &str) -> Option<antre_browser::Page> {
        let browser_session = self.session_ids.read().await.get(session_key).cloned()?;
        self.manager.get()?.existing_page(&browser_session).await
    }
}

impl BrowserTool {
    const DEFAULT_SESSION_KEY: &'static str = "main";
    /// Maximum number of tracked browser sessions. When exceeded the oldest
    /// entry (by insertion order, approximated by picking an arbitrary key) is
    /// evicted to prevent unbounded memory growth from abandoned chats.
    const MAX_TRACKED_SESSIONS: usize = 128;
    /// Long enough for a quick fix-up by the user (a login, a captcha)
    /// without holding the agent's turn for minutes.
    const TAKEOVER_WAIT: Duration = Duration::from_secs(120);

    /// Create a new browser tool from browser configuration.
    pub fn new(config: antre_browser::BrowserConfig) -> Self {
        Self {
            config,
            manager: Arc::new(OnceCell::new()),
            sandbox_router: None,
            session_ids: Arc::new(RwLock::new(HashMap::new())),
            takeover: Arc::new(BrowserTakeover::default()),
            takeover_wait: Self::TAKEOVER_WAIT,
        }
    }

    #[must_use]
    pub fn with_takeover_wait(mut self, wait: Duration) -> Self {
        self.takeover_wait = wait;
        self
    }

    /// Attach a sandbox router for per-session sandbox mode resolution.
    pub fn with_sandbox_router(mut self, router: Arc<SandboxRouter>) -> Self {
        self.sandbox_router = Some(router);
        self
    }

    /// Create from config; returns `None` if browser is disabled.
    pub fn from_config(config: &antre_config::schema::BrowserConfig) -> Option<Self> {
        if !config.enabled {
            return None;
        }
        let browser_config = antre_browser::BrowserConfig::from(config);
        Some(Self::new(browser_config))
    }

    /// Create from the full tools config so browser sandbox containers can
    /// share exec sandbox host path resolution.
    ///
    /// `container_prefix` is the one of the browsers of this Antre instance:
    /// the default is the same for all, which then delete each other's.
    pub fn from_tools_config(
        config: &antre_config::schema::ToolsConfig,
        container_prefix: Option<String>,
    ) -> Option<Self> {
        if !config.browser.enabled {
            return None;
        }
        let mut browser_config = antre_browser::BrowserConfig::from(&config.browser);
        browser_config.host_data_dir = config
            .exec
            .sandbox
            .host_data_dir
            .as_ref()
            .map(std::path::PathBuf::from);
        if let Some(container_prefix) = container_prefix {
            browser_config.container_prefix = container_prefix;
        }
        Some(Self::new(browser_config))
    }

    /// A handle on this tool's browsers for the live view.
    #[must_use]
    pub fn agent_browsers(&self) -> AgentBrowsers {
        AgentBrowsers {
            manager: Arc::clone(&self.manager),
            session_ids: Arc::clone(&self.session_ids),
            takeover: Arc::clone(&self.takeover),
        }
    }

    fn cache_key(session_key: Option<&str>) -> Cow<'static, str> {
        match session_key {
            Some(k) => Cow::Owned(k.to_string()),
            None => Cow::Borrowed(Self::DEFAULT_SESSION_KEY),
        }
    }

    /// Clear the tracked browser session for the current chat/session context
    /// (e.g., after explicit close).
    async fn clear_session(&self, session_key: &str) {
        let mut guard = self.session_ids.write().await;
        guard.remove(session_key);
    }

    /// Save the browser session ID for future reuse in the same chat/session
    /// context.
    async fn save_session(&self, session_key: &str, session_id: &str) {
        if !session_id.is_empty() {
            let mut guard = self.session_ids.write().await;
            // Evict an arbitrary entry when at capacity to bound memory.
            if guard.len() >= Self::MAX_TRACKED_SESSIONS
                && !guard.contains_key(session_key)
                && let Some(evict_key) = guard.keys().next().cloned()
            {
                debug!(evicted = %evict_key, "browser session cache full, evicting entry");
                guard.remove(&evict_key);
            }
            guard.insert(session_key.to_string(), session_id.to_string());
        }
    }

    /// Get the tracked browser session ID for the current chat/session
    /// context, if available.
    async fn get_saved_session(&self, session_key: &str) -> Option<String> {
        let guard = self.session_ids.read().await;
        guard.get(session_key).cloned()
    }

    async fn manager(&self) -> Arc<BrowserManager> {
        Arc::clone(
            self.manager
                .get_or_init(|| async {
                    let config = self.config.clone();
                    match tokio::task::spawn_blocking(move || {
                        // Browser detection/container cleanup can block.
                        antre_browser::detect::check_and_warn(config.chrome_path.as_deref());
                        Arc::new(BrowserManager::new(config))
                    })
                    .await
                    {
                        Ok(manager) => manager,
                        Err(error) => {
                            tracing::warn!(
                                %error,
                                "browser tool warmup worker failed, falling back to inline initialization"
                            );
                            let config = self.config.clone();
                            antre_browser::detect::check_and_warn(config.chrome_path.as_deref());
                            Arc::new(BrowserManager::new(config))
                        },
                    }
                })
                .await,
        )
    }
}

#[async_trait]
impl AgentTool for BrowserTool {
    fn name(&self) -> &str {
        "browser"
    }

    fn description(&self) -> &str {
        "Control a real browser to interact with web pages.\n\n\
         USE THIS TOOL when the user says 'browse', 'browser', 'open in browser', \
         or needs interaction (clicking, forms, screenshots, JavaScript-heavy pages).\n\n\
         REQUIRED: You MUST specify an 'action' parameter. Example:\n\
         {\"action\": \"navigate\", \"url\": \"https://example.com\"}\n\n\
         Actions: navigate, screenshot, snapshot, click, type, scroll, evaluate, wait, close\n\n\
         BROWSER CHOICE: optionally set \"browser\" to choose one (auto, chrome, chromium, \
         edge, brave, opera, vivaldi, arc, obscura, lightpanda). If no browser is installed, Antre will try \
         to auto-install one.\n\n\
         SESSION: The browser session is automatically tracked per chat session. \
         After 'navigate', subsequent actions in the same chat will reuse the same \
         browser. No need to pass session_id.\n\n\
         WORKFLOW:\n\
         1. {\"action\": \"navigate\", \"url\": \"...\"} - opens URL in browser\n\
         2. {\"action\": \"snapshot\"} - get interactive elements with ref numbers\n\
         3. {\"action\": \"click\", \"ref_\": N} - click element by ref number\n\
         4. {\"action\": \"screenshot\"} - capture the current view\n\
         5. {\"action\": \"close\"} - close the browser when done"
    }

    fn parameters_schema(&self) -> serde_json::Value {
        serde_json::json!({
            "type": "object",
            "required": ["action"],
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["navigate", "screenshot", "snapshot", "click", "type", "scroll", "evaluate", "wait", "get_url", "get_title", "back", "forward", "refresh", "close"],
                    "description": "REQUIRED. The browser action to perform. Use 'navigate' with 'url' to open a page, 'snapshot' to see elements, 'screenshot' to capture."
                },
                "session_id": {
                    "type": "string",
                    "description": "Browser session ID (omit to create new session, or reuse existing)"
                },
                "browser": {
                    "type": "string",
                    "enum": ["auto", "chrome", "chromium", "edge", "brave", "opera", "vivaldi", "arc", "obscura", "lightpanda"],
                    "description": "Browser to use. Default: auto (first installed browser). Use 'obscura' or 'lightpanda' for lightweight headless browsing (no screenshots)."
                },
                "url": {
                    "type": "string",
                    "description": "URL to navigate to (for 'navigate' action)"
                },
                "ref_": {
                    "type": "integer",
                    "description": "Element reference number from snapshot (for click/type/scroll)"
                },
                "text": {
                    "type": "string",
                    "description": "Text to type (for 'type' action)"
                },
                "code": {
                    "type": "string",
                    "description": "JavaScript code to execute (for 'evaluate' action)"
                },
                "x": {
                    "type": "integer",
                    "description": "Horizontal scroll pixels (for 'scroll' action)"
                },
                "y": {
                    "type": "integer",
                    "description": "Vertical scroll pixels (for 'scroll' action)"
                },
                "full_page": {
                    "type": "boolean",
                    "description": "Capture full page screenshot vs viewport only"
                },
                "selector": {
                    "type": "string",
                    "description": "CSS selector to wait for (for 'wait' action)"
                },
                "timeout_ms": {
                    "type": "integer",
                    "description": "Timeout in milliseconds (default: 60000)"
                }
            }
        })
    }

    async fn execute(&self, params: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        let mut params = params;

        // Drop params the model set to explicit `null` so serde defaults apply
        // (see `strip_null_params` for why this matters).
        strip_null_params(&mut params);

        // Browser sandbox mode follows the session sandbox mode from the shared router.
        let session_key = Self::cache_key(params.get("_session_key").and_then(|v| v.as_str()));
        let sandbox_mode = if let Some(ref router) = self.sandbox_router {
            router.is_sandboxed(&session_key).await
        } else {
            debug!(
                session_key = %session_key,
                "browser running in host mode (no container backend)"
            );
            false
        };

        let waited = if self.takeover.is_held(&session_key) {
            let started = std::time::Instant::now();
            if !self
                .takeover
                .wait_released(&session_key, self.takeover_wait)
                .await
            {
                return Ok(serde_json::json!({
                    "success": false,
                    "paused": true,
                    "error": PAUSED_MESSAGE,
                }));
            }
            Some(started.elapsed())
        } else {
            None
        };

        // Inject saved session_id if LLM didn't provide one (or provided empty string)
        if let Some(obj) = params.as_object_mut() {
            // `strip_null_params` already removed an explicit `session_id: null`,
            // so only an absent key or an empty string needs the saved session.
            let needs_session = match obj.get("session_id") {
                None => true,
                Some(serde_json::Value::String(s)) if s.is_empty() => true,
                _ => false,
            };

            if needs_session && let Some(saved_sid) = self.get_saved_session(&session_key).await {
                debug!(
                    session_key = %session_key,
                    session_id = %saved_sid,
                    "injecting saved session_id (LLM didn't provide one)"
                );
                obj.insert("session_id".to_string(), serde_json::json!(saved_sid));
            }

            // Inject sandbox mode from session context
            obj.insert("sandbox".to_string(), serde_json::json!(sandbox_mode));
        }

        // Check if this is a "close" action - we'll clear saved session after
        let is_close = params
            .get("action")
            .and_then(|a| a.as_str())
            .is_some_and(|a| a == "close");

        // Try to parse the request, defaulting to "navigate" if action is missing
        let request: BrowserRequest = match serde_json::from_value(params.clone()) {
            Ok(req) => req,
            Err(e) if e.to_string().contains("missing field `action`") => {
                // Default to navigate action if action is missing but url is present
                if let Some(obj) = params.as_object_mut() {
                    if obj.contains_key("url") {
                        obj.insert("action".to_string(), serde_json::json!("navigate"));
                        serde_json::from_value(params)?
                    } else {
                        // No URL either - return helpful error
                        return Err(Error::message(
                            "Missing required 'action' field. Use: \
                             {\"action\": \"navigate\", \"url\": \"https://...\"} to open a page",
                        )
                        .into());
                    }
                } else {
                    return Err(e.into());
                }
            },
            Err(e) => return Err(e.into()),
        };

        let manager = self.manager().await;
        let response = manager.handle_request(request).await;

        // Track the session ID for future reuse
        if response.success {
            if is_close {
                self.clear_session(&session_key).await;
            } else {
                self.save_session(&session_key, &response.session_id).await;
            }
        }

        let mut value = serde_json::to_value(&response)?;
        if let Some(waited) = waited
            && let Some(object) = value.as_object_mut()
        {
            object.insert(
                "note".into(),
                format!(
                    "The user had control of the browser; this action waited {}s for them to \
                     hand it back. The page may have changed: check it before going on.",
                    waited.as_secs()
                )
                .into(),
            );
        }
        Ok(value)
    }

    async fn warmup(&self) -> anyhow::Result<()> {
        let started = std::time::Instant::now();
        let _ = self.manager().await;
        debug!(
            elapsed_ms = started.elapsed().as_millis(),
            "browser tool warmup complete"
        );
        Ok(())
    }
}

/// Remove top-level keys whose value is an explicit JSON `null` from tool params.
///
/// Some models (especially smaller local ones) emit `null` for optional
/// parameters they aren't using — e.g.
/// `{"action":"navigate","url":"…","ref_":null,"timeout_ms":null}`. serde's
/// `#[serde(default)]` only fills in *missing* fields, not present-but-`null`
/// ones, so a `null` numeric fails to deserialize into [`BrowserRequest`] with
/// `invalid type: null, expected u64`. Stripping nulls lets those fields fall
/// back to their defaults instead of erroring the whole call.
fn strip_null_params(params: &mut serde_json::Value) {
    if let Some(obj) = params.as_object_mut() {
        obj.retain(|_, v| !v.is_null());
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tool_name() {
        let config = antre_config::schema::BrowserConfig {
            enabled: true,
            ..Default::default()
        };
        let tool = BrowserTool::from_config(&config).unwrap();
        assert_eq!(tool.name(), "browser");
    }

    #[test]
    fn strip_null_params_lets_navigate_deserialize_with_null_optionals() {
        // Smaller models often emit explicit `null` for optional fields they
        // don't use. These present-but-null values break deserialization...
        let mut params = serde_json::json!({
            "action": "navigate",
            "url": "https://example.com",
            "ref_": null,
            "x": null,
            "y": null,
            "selector": null,
            "timeout_ms": null,
        });
        assert!(
            serde_json::from_value::<BrowserRequest>(params.clone()).is_err(),
            "null optionals should fail before stripping (regression guard)"
        );

        // ...but after stripping nulls, serde defaults apply and it parses.
        strip_null_params(&mut params);
        serde_json::from_value::<BrowserRequest>(params)
            .expect("navigate should parse once null optionals are stripped");
    }

    #[test]
    fn strip_null_params_keeps_real_values() {
        let mut params = serde_json::json!({"action":"click","ref_":14,"url":null});
        strip_null_params(&mut params);
        assert_eq!(params["action"], "click");
        assert_eq!(params["ref_"], 14);
        assert!(params.get("url").is_none(), "null key should be removed");
    }

    #[tokio::test]
    async fn actions_pause_while_the_user_holds_the_browser() {
        let config = antre_config::schema::BrowserConfig {
            enabled: true,
            ..Default::default()
        };
        let tool = BrowserTool::from_config(&config)
            .unwrap()
            .with_takeover_wait(Duration::from_millis(20));
        let browsers = tool.agent_browsers();
        let guard = browsers.take_control("chat-1");

        let paused = tool
            .execute(serde_json::json!({ "_session_key": "chat-1", "action": "snapshot" }))
            .await
            .unwrap();
        assert_eq!(paused["paused"], true);
        assert_eq!(paused["success"], false);
        assert!(paused["error"].as_str().unwrap().contains("Hand back"));

        // Another chat's browser is not paused: this request fails on its
        // own missing action instead.
        let other = tool
            .execute(serde_json::json!({ "_session_key": "chat-2" }))
            .await;
        assert!(other.unwrap_err().to_string().contains("action"));

        // Once handed back, a waiting action goes on.
        let tool = tool.with_takeover_wait(Duration::from_secs(5));
        let release = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            drop(guard);
        });
        let resumed = tool
            .execute(serde_json::json!({ "_session_key": "chat-1" }))
            .await;
        release.await.unwrap();
        assert!(resumed.unwrap_err().to_string().contains("action"));
    }

    #[test]
    fn test_disabled_returns_none() {
        let config = antre_config::schema::BrowserConfig {
            enabled: false,
            ..Default::default()
        };
        assert!(BrowserTool::from_config(&config).is_none());
    }

    #[test]
    fn from_tools_config_carries_exec_sandbox_host_data_dir() {
        let mut config = antre_config::schema::ToolsConfig::default();
        config.browser.enabled = true;
        config.exec.sandbox.host_data_dir = Some("/host/antre-data".to_string());

        let tool = BrowserTool::from_tools_config(&config, None).unwrap();

        assert_eq!(
            tool.config.host_data_dir.as_deref(),
            Some(std::path::Path::new("/host/antre-data"))
        );
    }

    #[test]
    fn from_tools_config_names_the_containers_after_the_instance() {
        let mut config = antre_config::schema::ToolsConfig::default();
        config.browser.enabled = true;

        let tool =
            BrowserTool::from_tools_config(&config, Some("antre-main-browser".into())).unwrap();

        assert_eq!(tool.config.container_prefix, "antre-main-browser");
    }

    #[test]
    fn test_parameters_schema_has_required_action() {
        let config = antre_config::schema::BrowserConfig {
            enabled: true,
            ..Default::default()
        };
        let tool = BrowserTool::from_config(&config).unwrap();
        let schema = tool.parameters_schema();
        let required = schema["required"].as_array().unwrap();
        assert!(
            required.iter().any(|v| v == "action"),
            "action should be in required fields"
        );
        let browser_values = schema["properties"]["browser"]["enum"].as_array().unwrap();
        assert!(
            browser_values.iter().any(|v| v == "lightpanda"),
            "lightpanda should be a selectable browser"
        );
    }

    #[tokio::test]
    async fn saved_browser_sessions_are_scoped_by_chat_session() {
        let config = antre_config::schema::BrowserConfig {
            enabled: true,
            ..Default::default()
        };
        let tool = BrowserTool::from_config(&config).unwrap();

        tool.save_session("web:session:one", "browser-session-one")
            .await;
        tool.save_session("web:session:two", "browser-session-two")
            .await;

        assert_eq!(
            tool.get_saved_session("web:session:one").await,
            Some("browser-session-one".to_string())
        );
        assert_eq!(
            tool.get_saved_session("web:session:two").await,
            Some("browser-session-two".to_string())
        );
        assert_eq!(tool.get_saved_session("web:session:three").await, None);
    }

    #[tokio::test]
    async fn empty_session_id_is_not_saved() {
        let config = antre_config::schema::BrowserConfig {
            enabled: true,
            ..Default::default()
        };
        let tool = BrowserTool::from_config(&config).unwrap();
        tool.save_session("web:session:one", "").await;
        assert_eq!(tool.get_saved_session("web:session:one").await, None);
    }

    #[tokio::test]
    async fn session_cache_evicts_when_full() {
        let config = antre_config::schema::BrowserConfig {
            enabled: true,
            ..Default::default()
        };
        let tool = BrowserTool::from_config(&config).unwrap();

        // Fill the cache to capacity
        for i in 0..BrowserTool::MAX_TRACKED_SESSIONS {
            tool.save_session(&format!("session-{i}"), &format!("sid-{i}"))
                .await;
        }
        assert_eq!(
            tool.session_ids.read().await.len(),
            BrowserTool::MAX_TRACKED_SESSIONS
        );

        // Adding one more should evict an entry and stay at capacity
        tool.save_session("session-new", "sid-new").await;
        let guard = tool.session_ids.read().await;
        assert_eq!(guard.len(), BrowserTool::MAX_TRACKED_SESSIONS);
        assert_eq!(guard.get("session-new"), Some(&"sid-new".to_string()));
    }

    #[tokio::test]
    async fn clearing_one_chat_session_keeps_other_browser_sessions() {
        let config = antre_config::schema::BrowserConfig {
            enabled: true,
            ..Default::default()
        };
        let tool = BrowserTool::from_config(&config).unwrap();

        tool.save_session("web:session:one", "browser-session-one")
            .await;
        tool.save_session("web:session:two", "browser-session-two")
            .await;

        tool.clear_session("web:session:one").await;

        assert_eq!(tool.get_saved_session("web:session:one").await, None);
        assert_eq!(
            tool.get_saved_session("web:session:two").await,
            Some("browser-session-two".to_string())
        );
    }
}
