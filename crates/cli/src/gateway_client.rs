//! One-shot RPC calls to a running gateway over `POST /api/rpc`.

use {anyhow::Result, clap::Args, serde_json::Value};

/// Where the gateway listens and how to authenticate.
#[derive(Args, Debug, Clone, Default)]
pub struct GatewayArgs {
    /// Gateway URL. Defaults to `http://127.0.0.1:<server.port>` from the config.
    #[arg(long)]
    pub host: Option<String>,
    /// API key for authentication.
    #[arg(long, env = "ANTRE_API_KEY")]
    pub api_key: Option<String>,
}

impl GatewayArgs {
    /// The explicit host, or the local gateway from the config.
    pub fn host(&self) -> Result<String> {
        if let Some(host) = &self.host {
            return Ok(host.clone());
        }
        let port = antre_config::discover_and_load().server.port;
        if port == 0 {
            anyhow::bail!("gateway port not configured (server.port is 0); pass --host");
        }
        Ok(format!("http://127.0.0.1:{port}"))
    }

    pub async fn rpc(&self, method: &str, params: Value) -> Result<Value> {
        rpc(&self.host()?, self.api_key.as_deref(), method, params).await
    }
}

/// Call `method` on the gateway at `host`.
pub async fn rpc(host: &str, api_key: Option<&str>, method: &str, params: Value) -> Result<Value> {
    let url = format!("{}/api/rpc", host.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()?;
    let mut request = client
        .post(&url)
        .json(&serde_json::json!({ "method": method, "params": params }));
    if let Some(key) = api_key {
        request = request.header("Authorization", format!("Bearer {key}"));
    }
    let response = request
        .send()
        .await
        .map_err(|e| anyhow::anyhow!("cannot reach gateway at {host}: {e}"))?;
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        anyhow::bail!(
            "gateway requires authentication: pass --api-key or set ANTRE_API_KEY (create a key in Settings › Authentication)"
        );
    }
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        anyhow::bail!("gateway returned {status}: {body}");
    }
    let body: Value = response.json().await?;
    rpc_payload(body)
}

/// The payload of an RPC response body, or its error.
fn rpc_payload(body: Value) -> Result<Value> {
    let failed = body.get("ok").and_then(Value::as_bool) == Some(false);
    if let Some(error) = body.get("error").filter(|error| !error.is_null()) {
        let message = error
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("unknown error");
        anyhow::bail!("RPC error: {message}");
    }
    if failed {
        anyhow::bail!("RPC error: unknown error");
    }
    Ok(body.get("payload").cloned().unwrap_or(body))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn payloads_and_errors_are_unwrapped() {
        let ok = rpc_payload(serde_json::json!({"ok": true, "payload": {"a": 1}})).unwrap();
        assert_eq!(ok["a"], 1);
        let bare = rpc_payload(serde_json::json!({"a": 2})).unwrap();
        assert_eq!(bare["a"], 2);
        let err = rpc_payload(serde_json::json!({"ok": false, "error": {"message": "nope"}}));
        assert!(err.unwrap_err().to_string().contains("nope"));
        assert!(rpc_payload(serde_json::json!({"ok": false})).is_err());
    }

    #[test]
    fn explicit_host_wins() {
        let args = GatewayArgs {
            host: Some("https://box:1234".into()),
            api_key: None,
        };
        assert_eq!(args.host().unwrap(), "https://box:1234");
    }
}
