//! `/loop` for the web UI and channels, and the `loop.*` RPCs.

use serde_json::{Value, json};

use super::{
    answer::{LoopAnswer, LoopError, LoopOutcome},
    command::{LoopCommand, parse},
    runner,
};

/// Run a `/loop` command for a session and say what happened.
pub(crate) fn run_command(session_key: &str, args: &str) -> Result<LoopAnswer, LoopError> {
    Ok(match parse(args)? {
        LoopCommand::Show => match runner::get(session_key)? {
            Some(entry) => LoopAnswer::with_loop(LoopOutcome::Shown, entry),
            None => LoopAnswer::without_loop(LoopOutcome::None),
        },
        LoopCommand::Stop => LoopAnswer::without_loop(match runner::stop(session_key)? {
            Some(_) => LoopOutcome::Stopped,
            None => LoopOutcome::NotRunning,
        }),
        LoopCommand::Start { prompt, interval } => {
            let entry = runner::start(session_key, &prompt, interval)?;
            LoopAnswer::with_loop(LoopOutcome::Started, entry)
        },
    })
}

fn session_key(params: &Value) -> Result<&str, String> {
    params
        .get("sessionKey")
        .and_then(Value::as_str)
        .filter(|key| !key.is_empty())
        .ok_or_else(|| "missing 'sessionKey'".to_string())
}

/// `loop.get`: `{ sessionKey }` → `{ loop }`.
pub(crate) fn rpc_get(params: &Value) -> Result<Value, LoopError> {
    Ok(json!({ "loop": runner::get(session_key(params)?)? }))
}

/// `loop.command`: `{ sessionKey, command }` → a [`LoopAnswer`], with
/// `command` the text after `/loop`.
pub(crate) fn rpc_command(params: &Value) -> Result<Value, LoopError> {
    let key = session_key(params)?;
    let command = params
        .get("command")
        .and_then(Value::as_str)
        .unwrap_or_default();
    Ok(json!(run_command(key, command)?))
}

/// `loop.stop`: `{ sessionKey }` → `{ stopped }`.
pub(crate) fn rpc_stop(params: &Value) -> Result<Value, LoopError> {
    Ok(json!({ "stopped": runner::stop(session_key(params)?)?.is_some() }))
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn loops_are_started_shown_and_stopped() {
        runner::install_for_tests();
        let params = json!({"sessionKey": "rpc-loop"});

        assert_eq!(rpc_get(&params).unwrap()["loop"], Value::Null);
        let shown = rpc_command(&json!({"sessionKey": "rpc-loop", "command": ""})).unwrap();
        assert!(shown["message"].as_str().unwrap().starts_with("No loop."));
        assert_eq!(shown["outcome"], "none");
        assert_eq!(shown["loop"], Value::Null);

        let started =
            rpc_command(&json!({"sessionKey": "rpc-loop", "command": "15m check the deploy"}))
                .unwrap();
        assert_eq!(started["outcome"], "started");
        assert_eq!(started["loop"]["intervalSecs"], 900);
        assert_eq!(started["loop"]["prompt"], "check the deploy");
        let message = started["message"].as_str().unwrap();
        assert!(
            message.starts_with("Loop started. Looping every 15m"),
            "{message}"
        );

        let bad = rpc_command(&json!({"sessionKey": "rpc-loop", "command": "10s too fast"}));
        assert_eq!(bad, Err(LoopError::interval_out_of_range()));
        assert_eq!(rpc_get(&params).unwrap()["loop"]["intervalSecs"], 900);

        let shown = rpc_command(&json!({"sessionKey": "rpc-loop", "command": "status"})).unwrap();
        assert_eq!(shown["outcome"], "shown");

        assert_eq!(rpc_stop(&params).unwrap()["stopped"], true);
        assert_eq!(rpc_stop(&params).unwrap()["stopped"], false);
        let stopped = rpc_command(&json!({"sessionKey": "rpc-loop", "command": "stop"})).unwrap();
        assert_eq!(stopped["outcome"], "not_running");
        assert!(rpc_get(&json!({})).is_err());
    }
}
