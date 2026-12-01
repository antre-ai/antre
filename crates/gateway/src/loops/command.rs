//! Parsing `/loop [interval] <prompt>` and describing a loop.

use std::time::Duration;

/// Shortest interval of a fixed loop.
pub(crate) const MIN_INTERVAL: Duration = Duration::from_secs(60);
/// Longest interval of a fixed loop, and longest self-paced delay.
pub(crate) const MAX_INTERVAL: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum LoopCommand {
    Show,
    Stop,
    Start {
        prompt: String,
        /// `None`: the agent picks each delay with `schedule_wakeup`.
        interval: Option<Duration>,
    },
}

/// Read `30s`, `5m`, `2h`, `1d`. `None` when `word` is not a duration.
pub(crate) fn parse_interval(word: &str) -> Option<Duration> {
    let split = word.find(|c: char| !c.is_ascii_digit())?;
    let (digits, unit) = word.split_at(split);
    let amount: u64 = digits.parse().ok()?;
    let seconds = match unit {
        "s" | "sec" | "secs" => 1,
        "m" | "min" | "mins" => 60,
        "h" | "hr" | "hrs" => 60 * 60,
        "d" | "day" | "days" => 24 * 60 * 60,
        _ => return None,
    };
    Some(Duration::from_secs(amount.checked_mul(seconds)?))
}

pub(crate) fn parse(args: &str) -> Result<LoopCommand, String> {
    let args = args.trim();
    match args {
        "" | "status" => return Ok(LoopCommand::Show),
        "stop" | "off" | "cancel" => return Ok(LoopCommand::Stop),
        _ => {},
    }
    let mut words = args.splitn(2, char::is_whitespace);
    let first = words.next().unwrap_or_default();
    let rest = words.next().unwrap_or_default().trim();
    let (first, rest) = match (first, rest.split_once(char::is_whitespace)) {
        ("every", Some((interval, prompt))) => (interval, prompt.trim()),
        _ => (first, rest),
    };
    let Some(interval) = parse_interval(first) else {
        return Ok(LoopCommand::Start {
            prompt: args.to_string(),
            interval: None,
        });
    };
    if rest.is_empty() {
        return Err(
            "/loop needs a prompt after the interval, e.g. /loop 10m check the build".into(),
        );
    }
    if interval < MIN_INTERVAL || interval > MAX_INTERVAL {
        return Err(format!(
            "the interval must be between {} and {}",
            describe_duration(MIN_INTERVAL),
            describe_duration(MAX_INTERVAL)
        ));
    }
    Ok(LoopCommand::Start {
        prompt: rest.to_string(),
        interval: Some(interval),
    })
}

/// `90s` → `1m 30s`, `3600s` → `1h`.
pub(crate) fn describe_duration(duration: Duration) -> String {
    let total = duration.as_secs();
    let parts = [
        (total / 86_400, "d"),
        (total % 86_400 / 3_600, "h"),
        (total % 3_600 / 60, "m"),
        (total % 60, "s"),
    ];
    let text: Vec<String> = parts
        .iter()
        .filter(|(amount, _)| *amount > 0)
        .map(|(amount, unit)| format!("{amount}{unit}"))
        .collect();
    if text.is_empty() {
        "0s".into()
    } else {
        text.join(" ")
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intervals_have_a_unit() {
        assert_eq!(parse_interval("30s"), Some(Duration::from_secs(30)));
        assert_eq!(parse_interval("5m"), Some(Duration::from_secs(300)));
        assert_eq!(parse_interval("2h"), Some(Duration::from_secs(7_200)));
        assert_eq!(parse_interval("1d"), Some(Duration::from_secs(86_400)));
        assert_eq!(parse_interval("10mins"), Some(Duration::from_secs(600)));
        assert_eq!(parse_interval("5"), None);
        assert_eq!(parse_interval("m5"), None);
        assert_eq!(parse_interval("5x"), None);
        assert_eq!(parse_interval("check"), None);
    }

    #[test]
    fn commands_are_parsed() {
        assert_eq!(parse("").unwrap(), LoopCommand::Show);
        assert_eq!(parse(" stop ").unwrap(), LoopCommand::Stop);
        assert_eq!(parse("10m check the deploy").unwrap(), LoopCommand::Start {
            prompt: "check the deploy".into(),
            interval: Some(Duration::from_secs(600)),
        });
        assert_eq!(parse("every 2h /review").unwrap(), LoopCommand::Start {
            prompt: "/review".into(),
            interval: Some(Duration::from_secs(7_200)),
        });
        assert_eq!(
            parse("watch the CI and fix it").unwrap(),
            LoopCommand::Start {
                prompt: "watch the CI and fix it".into(),
                interval: None,
            }
        );
    }

    #[test]
    fn bad_intervals_are_refused() {
        assert!(parse("10m").is_err(), "needs a prompt");
        assert!(parse("30s too fast").is_err());
        assert!(parse("2d too slow").is_err());
    }

    #[test]
    fn durations_read_naturally() {
        assert_eq!(describe_duration(Duration::from_secs(90)), "1m 30s");
        assert_eq!(describe_duration(Duration::from_secs(3_600)), "1h");
        assert_eq!(describe_duration(Duration::from_secs(90_000)), "1d 1h");
        assert_eq!(describe_duration(Duration::ZERO), "0s");
    }
}
