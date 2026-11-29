//! Parsing `/goal` arguments, shared by channels and the web UI.

/// What a `/goal` command asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum GoalCommand {
    Show,
    Pause,
    Resume,
    Stop,
    /// Stop and forget the goal.
    Clear,
    Set {
        objective: String,
        criteria: Option<String>,
        max_turns: Option<u32>,
    },
}

const CRITERIA_MARKERS: &[&str] = &["done when:", "done when", "until:"];

/// Split off `--turns N` (or `-n N`) wherever it appears.
fn take_turns(args: &str) -> Result<(String, Option<u32>), String> {
    let words: Vec<&str> = args.split_whitespace().collect();
    let mut kept = Vec::with_capacity(words.len());
    let mut turns = None;
    let mut index = 0;
    while index < words.len() {
        let word = words[index];
        let inline = word.strip_prefix("--turns=");
        if word == "--turns" || word == "-n" || inline.is_some() {
            let value = match inline {
                Some(value) => value,
                None => {
                    index += 1;
                    words
                        .get(index)
                        .copied()
                        .ok_or_else(|| format!("{word} needs a number of turns"))?
                },
            };
            let parsed = value
                .parse::<u32>()
                .map_err(|_| format!("invalid number of turns: {value}"))?;
            turns = Some(parsed);
        } else {
            kept.push(word);
        }
        index += 1;
    }
    Ok((kept.join(" "), turns))
}

/// Parse what follows `/goal`.
///
/// `/goal <objective> [done when: <criteria>] [--turns N]` sets a goal;
/// `/goal`, `status`, `pause`, `resume`, `stop` and `clear` manage it.
pub(crate) fn parse(args: &str) -> Result<GoalCommand, String> {
    let trimmed = args.trim();
    match trimmed.to_ascii_lowercase().as_str() {
        "" | "status" | "show" => return Ok(GoalCommand::Show),
        "pause" => return Ok(GoalCommand::Pause),
        "resume" | "continue" => return Ok(GoalCommand::Resume),
        "stop" | "cancel" => return Ok(GoalCommand::Stop),
        "clear" | "reset" => return Ok(GoalCommand::Clear),
        _ => {},
    }
    let (text, max_turns) = take_turns(trimmed)?;
    let lower = text.to_ascii_lowercase();
    let split = CRITERIA_MARKERS
        .iter()
        .filter_map(|marker| lower.find(marker).map(|at| (at, marker.len())))
        .min_by_key(|(at, _)| *at);
    let (objective, criteria) = match split {
        Some((at, len)) => (
            text[..at]
                .trim()
                .trim_end_matches(['-', ',', ';', '|'])
                .trim(),
            Some(text[at + len..].trim().to_string()).filter(|c| !c.is_empty()),
        ),
        None => (text.trim(), None),
    };
    if objective.is_empty() {
        return Err("usage: /goal <objective> [done when: <criteria>] [--turns N]".into());
    }
    Ok(GoalCommand::Set {
        objective: objective.to_string(),
        criteria,
        max_turns,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn set(objective: &str, criteria: Option<&str>, max_turns: Option<u32>) -> GoalCommand {
        GoalCommand::Set {
            objective: objective.into(),
            criteria: criteria.map(String::from),
            max_turns,
        }
    }

    #[test]
    fn management_words_are_commands() {
        assert_eq!(parse(""), Ok(GoalCommand::Show));
        assert_eq!(parse(" Status "), Ok(GoalCommand::Show));
        assert_eq!(parse("pause"), Ok(GoalCommand::Pause));
        assert_eq!(parse("resume"), Ok(GoalCommand::Resume));
        assert_eq!(parse("STOP"), Ok(GoalCommand::Stop));
        assert_eq!(parse("clear"), Ok(GoalCommand::Clear));
    }

    #[test]
    fn objectives_take_criteria_and_a_turn_budget() {
        assert_eq!(
            parse("make the build green"),
            Ok(set("make the build green", None, None))
        );
        assert_eq!(
            parse("fix the flaky test, done when: it passes 10 times --turns 8"),
            Ok(set(
                "fix the flaky test",
                Some("it passes 10 times"),
                Some(8)
            ))
        );
        assert_eq!(
            parse("-n 3 write the release notes Done when the draft is in docs/"),
            Ok(set(
                "write the release notes",
                Some("the draft is in docs/"),
                Some(3)
            ))
        );
        assert_eq!(
            parse("tidy up --turns=5"),
            Ok(set("tidy up", None, Some(5)))
        );
    }

    #[test]
    fn bad_input_is_explained() {
        assert!(parse("--turns").unwrap_err().contains("needs a number"));
        assert!(
            parse("go --turns many")
                .unwrap_err()
                .contains("invalid number")
        );
        assert!(
            parse("done when: it works")
                .unwrap_err()
                .starts_with("usage")
        );
    }
}
