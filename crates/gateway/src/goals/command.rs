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
        /// Validation command run before each check.
        check: Option<String>,
    },
}

const CRITERIA_MARKERS: &[&str] = &["done when:", "done when", "until:"];
const CHECK_FLAG: &str = "--check";
const USAGE: &str =
    "usage: /goal [--check \"<command>\"] <objective> [done when: <criteria>] [--turns N]";

/// Where `--check` starts as a word of its own.
fn find_check_flag(args: &str) -> Option<usize> {
    args.match_indices(CHECK_FLAG)
        .map(|(at, _)| at)
        .find(|&at| {
            let before = args[..at].chars().next_back();
            let after = args[at + CHECK_FLAG.len()..].chars().next();
            before.is_none_or(char::is_whitespace)
                && after.is_none_or(|next| next.is_whitespace() || next == '=')
        })
}

/// Split off `--check "<command>"`, `--check '<command>'`, `--check=<word>`
/// or `--check <word>`. Quotes keep the command's spaces.
fn take_check(args: &str) -> Result<(String, Option<String>), String> {
    let Some(at) = find_check_flag(args) else {
        return Ok((args.to_string(), None));
    };
    let after_flag = &args[at + CHECK_FLAG.len()..];
    let value_start = after_flag
        .strip_prefix('=')
        .unwrap_or_else(|| after_flag.trim_start());
    let (command, rest) = match value_start.chars().next() {
        Some(quote @ ('"' | '\'')) => {
            let body = &value_start[1..];
            let end = body
                .find(quote)
                .ok_or_else(|| format!("{CHECK_FLAG} has an unclosed {quote}"))?;
            (&body[..end], &body[end + 1..])
        },
        _ => {
            let end = value_start
                .find(char::is_whitespace)
                .unwrap_or(value_start.len());
            (&value_start[..end], &value_start[end..])
        },
    };
    let command = command.trim();
    if command.is_empty() {
        return Err(format!("{CHECK_FLAG} needs a command"));
    }
    let remaining = format!("{} {}", &args[..at], rest);
    if find_check_flag(&remaining).is_some() {
        return Err(format!("only one {CHECK_FLAG} per goal"));
    }
    Ok((remaining, Some(command.to_string())))
}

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
/// `/goal [--check "<command>"] <objective> [done when: <criteria>] [--turns N]`
/// sets a goal;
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
    let (without_check, check) = take_check(trimmed)?;
    let (text, max_turns) = take_turns(&without_check)?;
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
        return Err(USAGE.into());
    }
    Ok(GoalCommand::Set {
        objective: objective.to_string(),
        criteria,
        max_turns,
        check,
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
            check: None,
        }
    }

    fn checked(objective: &str, check: &str, max_turns: Option<u32>) -> GoalCommand {
        GoalCommand::Set {
            objective: objective.into(),
            criteria: None,
            max_turns,
            check: Some(check.into()),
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
    fn a_validation_command_can_be_declared() {
        assert_eq!(
            parse("--check \"cargo test -p foo\" fix the parser"),
            Ok(checked("fix the parser", "cargo test -p foo", None))
        );
        assert_eq!(
            parse("fix the parser --check 'just lint' --turns 4"),
            Ok(checked("fix the parser", "just lint", Some(4)))
        );
        assert_eq!(
            parse("tidy up --check=make"),
            Ok(checked("tidy up", "make", None))
        );
        assert_eq!(
            parse("ship it --check ./ci.sh"),
            Ok(checked("ship it", "./ci.sh", None))
        );
        assert_eq!(
            parse("explain the --checkout flow"),
            Ok(set("explain the --checkout flow", None, None))
        );
    }

    #[test]
    fn bad_validation_commands_are_explained() {
        assert!(parse("go --check").unwrap_err().contains("needs a command"));
        assert!(
            parse("go --check \"cargo test")
                .unwrap_err()
                .contains("unclosed")
        );
        assert!(
            parse("go --check a --check b")
                .unwrap_err()
                .contains("only one")
        );
        assert!(parse("--check make").unwrap_err().starts_with("usage"));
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
