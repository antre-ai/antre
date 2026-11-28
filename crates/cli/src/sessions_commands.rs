//! `antre sessions` and `antre models`: read the running gateway over RPC.

use {anyhow::Result, clap::Subcommand, serde_json::Value};

use crate::gateway_client::GatewayArgs;

#[derive(Subcommand)]
pub enum SessionAction {
    /// List sessions, most recently updated first.
    List {
        /// Include archived sessions.
        #[arg(long)]
        all: bool,
        /// Print the raw JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        gateway: GatewayArgs,
    },
    /// Show the last messages of a session.
    History {
        key: String,
        /// Number of messages to show.
        #[arg(long, default_value_t = 20)]
        limit: u64,
        /// Print the raw JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        gateway: GatewayArgs,
    },
    /// Clear a session's history (the session itself stays).
    Clear {
        key: String,
        #[command(flatten)]
        gateway: GatewayArgs,
    },
    /// Token usage and estimated cost, for one session or all of them.
    Usage {
        /// Session key; all sessions when omitted.
        key: Option<String>,
        /// Print the raw JSON.
        #[arg(long)]
        json: bool,
        #[command(flatten)]
        gateway: GatewayArgs,
    },
}

pub async fn handle_sessions(action: SessionAction) -> Result<()> {
    match action {
        SessionAction::List { all, json, gateway } => {
            let sessions = gateway.rpc("sessions.list", serde_json::json!({})).await?;
            if json {
                return print_json(&sessions);
            }
            print!("{}", render_sessions(&sessions, all));
        },
        SessionAction::History {
            key,
            limit,
            json,
            gateway,
        } => {
            let preview = gateway
                .rpc(
                    "sessions.preview",
                    serde_json::json!({ "key": key, "limit": limit }),
                )
                .await?;
            if json {
                return print_json(&preview);
            }
            print!("{}", render_history(&preview));
        },
        SessionAction::Clear { key, gateway } => {
            gateway
                .rpc("sessions.reset", serde_json::json!({ "key": key }))
                .await?;
            eprintln!("Cleared {key}.");
        },
        SessionAction::Usage { key, json, gateway } => {
            let params = match &key {
                Some(key) => serde_json::json!({ "sessionKey": key }),
                None => serde_json::json!({}),
            };
            let usage = gateway.rpc("usage.cost", params).await?;
            if json {
                return print_json(&usage);
            }
            print!("{}", render_usage(&usage));
        },
    }
    Ok(())
}

/// `antre models`: models the gateway can use.
pub async fn handle_models(json: bool, gateway: GatewayArgs) -> Result<()> {
    let models = gateway.rpc("models.list", serde_json::json!({})).await?;
    if json {
        return print_json(&models);
    }
    print!("{}", render_models(&models));
    Ok(())
}

fn print_json(value: &Value) -> Result<()> {
    println!("{}", serde_json::to_string_pretty(value)?);
    Ok(())
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn render_sessions(sessions: &Value, include_archived: bool) -> String {
    let mut rows: Vec<&Value> = sessions
        .as_array()
        .map(|items| items.iter().collect())
        .unwrap_or_default();
    rows.retain(|row| include_archived || row.get("archived") != Some(&Value::Bool(true)));
    rows.sort_by_key(|row| std::cmp::Reverse(row.get("updatedAt").and_then(Value::as_u64)));
    if rows.is_empty() {
        return "No sessions.\n".into();
    }
    let mut out = String::new();
    for row in rows {
        let label = text(row, "label");
        let messages = row.get("messageCount").and_then(Value::as_u64).unwrap_or(0);
        let model = text(row, "model");
        out.push_str(&format!("{}  {messages} msgs", text(row, "key")));
        if !model.is_empty() {
            out.push_str(&format!("  {model}"));
        }
        if !label.is_empty() {
            out.push_str(&format!("  {label}"));
        }
        out.push('\n');
    }
    out
}

fn render_history(preview: &Value) -> String {
    let messages = preview
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if messages.is_empty() {
        return "No messages.\n".into();
    }
    messages
        .iter()
        .map(|message| {
            let content = match message.get("content") {
                Some(Value::String(text)) => text.clone(),
                Some(other) => other.to_string(),
                None => String::new(),
            };
            format!("[{}] {}\n", text(message, "role"), content.trim())
        })
        .collect()
}

fn render_usage(usage: &Value) -> String {
    let cost = usage
        .get("totalCost")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let turns = usage.get("turns").and_then(Value::as_u64).unwrap_or(0);
    let unpriced = usage
        .get("unpricedTurns")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let mut out = format!("${cost:.4} over {turns} turns");
    if unpriced > 0 {
        out.push_str(&format!(" ({unpriced} without a catalog price)"));
    }
    out.push('\n');
    for model in usage
        .get("models")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let tokens = model.get("tokens").cloned().unwrap_or_default();
        let count = |key: &str| tokens.get(key).and_then(Value::as_u64).unwrap_or(0);
        let price = model
            .get("cost")
            .and_then(Value::as_f64)
            .map_or_else(|| "unpriced".to_string(), |cost| format!("${cost:.4}"));
        out.push_str(&format!(
            "  {}/{}  {price}  in {} out {} cache r/w {}/{}\n",
            text(model, "provider"),
            text(model, "model"),
            count("input"),
            count("output"),
            count("cacheRead"),
            count("cacheWrite"),
        ));
    }
    out
}

fn render_models(models: &Value) -> String {
    let rows = models.as_array().cloned().unwrap_or_default();
    if rows.is_empty() {
        return "No models available. Configure a provider first.\n".into();
    }
    rows.iter()
        .map(|model| {
            let name = text(model, "displayName");
            let mut line = text(model, "id").to_string();
            if !name.is_empty() {
                line.push_str(&format!("  {name}"));
            }
            if model.get("unsupported") == Some(&Value::Bool(true)) {
                line.push_str("  (unsupported)");
            }
            line.push('\n');
            line
        })
        .collect()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn sessions_render_newest_first_and_hide_archived() {
        let sessions = serde_json::json!([
            {"key": "old", "updatedAt": 1, "messageCount": 2},
            {"key": "new", "updatedAt": 5, "messageCount": 3, "model": "anthropic::x", "label": "Work"},
            {"key": "gone", "updatedAt": 9, "archived": true},
        ]);
        assert_eq!(
            render_sessions(&sessions, false),
            "new  3 msgs  anthropic::x  Work\nold  2 msgs\n"
        );
        assert!(render_sessions(&sessions, true).starts_with("gone"));
        assert_eq!(
            render_sessions(&serde_json::json!([]), false),
            "No sessions.\n"
        );
    }

    #[test]
    fn history_and_models_render_one_line_each() {
        let preview = serde_json::json!({"messages": [
            {"role": "user", "content": "hello "},
            {"role": "assistant", "content": [{"type": "text", "text": "hi"}]},
        ]});
        let rendered = render_history(&preview);
        assert!(
            rendered.starts_with("[user] hello\n[assistant] "),
            "{rendered}"
        );
        let models = serde_json::json!([
            {"id": "anthropic::a", "displayName": "A"},
            {"id": "x::b", "unsupported": true},
        ]);
        assert_eq!(
            render_models(&models),
            "anthropic::a  A\nx::b  (unsupported)\n"
        );
        assert!(render_models(&serde_json::json!([])).contains("No models"));
    }

    #[test]
    fn usage_renders_totals_and_models() {
        let usage = serde_json::json!({
            "totalCost": 1.5, "turns": 3, "unpricedTurns": 1,
            "models": [
                {"provider": "anthropic", "model": "a", "cost": 1.5, "tokens": {"input": 10, "output": 2, "cacheRead": 0, "cacheWrite": 0}},
                {"provider": "x", "model": "b", "cost": null, "tokens": {"input": 1}},
            ]
        });
        let rendered = render_usage(&usage);
        assert!(
            rendered.starts_with("$1.5000 over 3 turns (1 without a catalog price)\n"),
            "{rendered}"
        );
        assert!(
            rendered.contains("anthropic/a  $1.5000  in 10 out 2"),
            "{rendered}"
        );
        assert!(rendered.contains("x/b  unpriced"), "{rendered}");
    }
}
