//! `/loop` for the web UI and channels, and the `loop.*` RPCs.

use std::time::Duration;

use serde_json::{Value, json};

use super::{
    command::{LoopCommand, describe_duration, parse},
    runner,
    store::SessionLoop,
};

/// One line saying what a loop does and when it runs next.
pub(crate) fn describe(entry: &SessionLoop) -> String {
    let pace = match entry.interval_secs {
        Some(seconds) => format!("every {}", describe_duration(Duration::from_secs(seconds))),
        None => "self-paced".to_string(),
    };
    let next = match entry.next_at {
        Some(next_at) => {
            let wait = (next_at - runner::now_ms()).max(0);
            let wait = Duration::from_millis(u64::try_from(wait).unwrap_or(0));
            if wait.as_secs() == 0 {
                "next run now".to_string()
            } else {
                format!(
                    "next run in {}",
                    describe_duration(Duration::from_secs(wait.as_secs()))
                )
            }
        },
        None => "running now".to_string(),
    };
    format!(
        "Looping {pace} ({next}, {runs} run(s) so far): {prompt}",
        runs = entry.iterations,
        prompt = entry.prompt
    )
}

/// Run a `/loop` command for a session and say what happened.
pub(crate) fn run_command(session_key: &str, args: &str) -> Result<String, String> {
    Ok(match parse(args)? {
        LoopCommand::Show => match runner::get(session_key)? {
            Some(entry) => describe(&entry),
            None => "No loop. Start one with /loop [interval] <prompt>, e.g. /loop 10m check \
                     the build, or /loop <prompt> to let the agent pick each delay."
                .to_string(),
        },
        LoopCommand::Stop => match runner::stop(session_key)? {
            Some(_) => "Loop stopped.".to_string(),
            None => "No loop is running.".to_string(),
        },
        LoopCommand::Start { prompt, interval } => {
            let entry = runner::start(session_key, &prompt, interval)?;
            format!("Loop started. {}", describe(&entry))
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
pub(crate) fn rpc_get(params: &Value) -> Result<Value, String> {
    Ok(json!({ "loop": runner::get(session_key(params)?)? }))
}

/// `loop.command`: `{ sessionKey, command }` → `{ loop, message }`, with
/// `command` the text after `/loop`.
pub(crate) fn rpc_command(params: &Value) -> Result<Value, String> {
    let key = session_key(params)?;
    let command = params
        .get("command")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let message = run_command(key, command)?;
    Ok(json!({ "loop": runner::get(key)?, "message": message }))
}

/// `loop.stop`: `{ sessionKey }` → `{ stopped }`.
pub(crate) fn rpc_stop(params: &Value) -> Result<Value, String> {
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

        let started =
            rpc_command(&json!({"sessionKey": "rpc-loop", "command": "15m check the deploy"}))
                .unwrap();
        assert_eq!(started["loop"]["intervalSecs"], 900);
        assert_eq!(started["loop"]["prompt"], "check the deploy");
        let message = started["message"].as_str().unwrap();
        assert!(
            message.starts_with("Loop started. Looping every 15m"),
            "{message}"
        );

        let bad = rpc_command(&json!({"sessionKey": "rpc-loop", "command": "10s too fast"}));
        assert!(bad.is_err());
        assert_eq!(rpc_get(&params).unwrap()["loop"]["intervalSecs"], 900);

        assert_eq!(rpc_stop(&params).unwrap()["stopped"], true);
        assert_eq!(rpc_stop(&params).unwrap()["stopped"], false);
        assert!(rpc_get(&json!({})).is_err());
    }

    #[test]
    fn descriptions_say_the_pace_and_the_next_run() {
        let entry = SessionLoop {
            session_key: "s".into(),
            prompt: "watch CI".into(),
            interval_secs: None,
            next_at: None,
            iterations: 2,
            created_at: 0,
            expires_at: 0,
            reason: None,
        };
        assert_eq!(
            describe(&entry),
            "Looping self-paced (running now, 2 run(s) so far): watch CI"
        );
    }
}
