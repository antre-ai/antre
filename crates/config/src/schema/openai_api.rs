use serde::{Deserialize, Serialize};

/// OpenAI-compatible HTTP API served under `/v1` (`[openai_api]`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct OpenAiApiConfig {
    /// Serve `/v1/*`. Off by default; every request still needs an API key
    /// with an `openai.*` scope.
    pub enabled: bool,
    /// Requests each key may make per minute. 0 disables the limit.
    pub requests_per_minute: u32,
    /// Longest an agent-mode request may run before it is aborted.
    pub agent_timeout_secs: u64,
    /// Tools an agent-mode request may use.
    pub agent_tools: OpenAiAgentTools,
    /// Browser origins allowed to call `/v1` cross-origin. Empty keeps CORS
    /// off: only same-origin pages and non-browser clients can call.
    pub allowed_origins: Vec<String>,
}

impl Default for OpenAiApiConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            requests_per_minute: 60,
            agent_timeout_secs: 600,
            agent_tools: OpenAiAgentTools::default(),
            allowed_origins: Vec::new(),
        }
    }
}

/// Tool access of an agent run started through the OpenAI-compatible API.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OpenAiAgentTools {
    /// The agent's full tool set, as in the web UI.
    #[default]
    Trusted,
    /// Only tools marked safe for untrusted callers (as for webhooks).
    Public,
    /// No tools: the agent answers from its prompt and memory only.
    None,
}

impl OpenAiApiConfig {
    /// Problems that make this section invalid, as `(field, message)`.
    #[must_use]
    pub fn problems(&self) -> Vec<(String, String)> {
        let mut problems = Vec::new();
        if self.agent_timeout_secs == 0 {
            problems.push((
                "agent_timeout_secs".to_string(),
                "agent_timeout_secs must be at least 1".to_string(),
            ));
        }
        for (index, origin) in self.allowed_origins.iter().enumerate() {
            let message = if origin == "*" {
                "a wildcard origin is not accepted; list each origin".to_string()
            } else if is_valid_origin(origin) {
                continue;
            } else {
                format!("'{origin}' is not an origin (scheme://host[:port], no path)")
            };
            problems.push((format!("allowed_origins[{index}]"), message));
        }
        problems
    }

    /// Whether a browser `Origin` header value may call `/v1` cross-origin.
    #[must_use]
    pub fn allows_origin(&self, origin: &str) -> bool {
        self.allowed_origins
            .iter()
            .any(|allowed| allowed.trim_end_matches('/').eq_ignore_ascii_case(origin))
    }
}

/// `http(s)://host[:port]` with nothing after the authority.
#[must_use]
pub fn is_valid_origin(value: &str) -> bool {
    let Some(rest) = value
        .strip_prefix("https://")
        .or_else(|| value.strip_prefix("http://"))
    else {
        return false;
    };
    !rest.is_empty() && !rest.contains(['/', '?', '#', '@', ' ', '*'])
}
