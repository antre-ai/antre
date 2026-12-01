//! `schedule_wakeup`: how the agent paces a `/loop` or ends it.

use std::time::Duration;

use {
    antre_agents::tool_registry::AgentTool,
    async_trait::async_trait,
    serde_json::{Value, json},
};

use super::{
    command::{MAX_INTERVAL, MIN_INTERVAL, describe_duration},
    runner,
};

pub(crate) struct ScheduleWakeupTool;

#[async_trait]
impl AgentTool for ScheduleWakeupTool {
    fn name(&self) -> &str {
        "schedule_wakeup"
    }

    fn description(&self) -> &str {
        "Pace the /loop running in this session: run its prompt again after delay_secs \
         (60 to 86400), with a short reason the user sees, or end the loop with stop: true. \
         Pick the delay from how fast what you wait on changes: a CI run that takes 8 minutes \
         deserves one check after about 480 seconds, not eight checks a minute apart. In a \
         self-paced loop, not calling it ends the loop after the current turn."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "delay_secs": {
                    "type": "integer",
                    "description": "Seconds until the next run (60 to 86400)."
                },
                "reason": {
                    "type": "string",
                    "description": "One short sentence on what you wait for."
                },
                "stop": {
                    "type": "boolean",
                    "description": "End the loop instead of scheduling another run."
                }
            }
        })
    }

    #[tracing::instrument(skip(self, params))]
    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        if params
            .get("_spawn_depth")
            .and_then(Value::as_u64)
            .is_some_and(|depth| depth > 0)
        {
            anyhow::bail!("schedule_wakeup is only for the session's own agent");
        }
        let session_key = params
            .get("_session_key")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("schedule_wakeup needs a session"))?;
        if params.get("stop").and_then(Value::as_bool).unwrap_or(false) {
            return match runner::stop(session_key).map_err(anyhow::Error::msg)? {
                Some(_) => Ok(json!({ "stopped": true, "message": "The loop is stopped." })),
                None => anyhow::bail!("no /loop is running in this session"),
            };
        }
        let seconds = params
            .get("delay_secs")
            .and_then(Value::as_u64)
            .ok_or_else(|| anyhow::anyhow!("pass delay_secs, or stop: true"))?;
        let delay = Duration::from_secs(seconds).clamp(MIN_INTERVAL, MAX_INTERVAL);
        let reason = params
            .get("reason")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|reason| !reason.is_empty())
            .map(String::from);
        let entry = runner::wakeup(session_key, delay, reason).map_err(anyhow::Error::msg)?;
        Ok(json!({
            "nextAt": entry.next_at,
            "message": format!("The loop runs again in {}.", describe_duration(delay)),
        }))
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_agent_paces_and_ends_its_loop() {
        runner::install_for_tests();
        let key = "wakeup-test";

        let none = ScheduleWakeupTool
            .execute(json!({"_session_key": key, "delay_secs": 300}))
            .await;
        assert!(none.is_err(), "no loop yet");

        runner::start(key, "watch CI", None).unwrap();
        let before = runner::now_ms();
        let paced = ScheduleWakeupTool
            .execute(json!({"_session_key": key, "delay_secs": 5, "reason": "CI is queued"}))
            .await
            .unwrap();
        assert_eq!(
            paced["message"], "The loop runs again in 1m.",
            "clamped to the minimum"
        );
        let entry = runner::get(key).unwrap().unwrap();
        assert!(entry.next_at.unwrap() >= before + 60_000);
        assert_eq!(entry.reason.as_deref(), Some("CI is queued"));

        let sub_agent = ScheduleWakeupTool
            .execute(json!({"_session_key": key, "_spawn_depth": 1, "stop": true}))
            .await;
        assert!(sub_agent.is_err());
        assert!(
            ScheduleWakeupTool
                .execute(json!({"_session_key": key}))
                .await
                .is_err()
        );

        let stopped = ScheduleWakeupTool
            .execute(json!({"_session_key": key, "stop": true}))
            .await
            .unwrap();
        assert_eq!(stopped["stopped"], true);
        assert!(runner::get(key).unwrap().is_none());
    }
}
