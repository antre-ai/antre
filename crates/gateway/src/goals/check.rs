//! The progress check run after each goal turn: a short model call that
//! reads the goal and the latest exchange and says whether to go on.

use {
    antre_protocol::{GoalReason, GoalTurnNotice, GoalTurnPhase, MessageOrigin},
    antre_sessions::goals::SessionGoal,
};

use super::validation::Validation;

/// Longest slice of the latest exchange shown to the check.
const MAX_EXCHANGE_CHARS: usize = 8_000;

pub(crate) const SYSTEM_PROMPT: &str = "You check progress on a goal an AI agent is working \
toward across several turns. Read the goal, its completion criteria, and the agent's latest \
turn. When a validation command ran, its result is given: it passed, but judge the criteria it \
cannot test yourself. Decide one verdict:\n\
- \"done\": the criteria are met, or without criteria the objective is clearly achieved, as \
shown by the turn itself (results, passing checks, delivered output). Claims without evidence \
are not enough.\n\
- \"blocked\": the agent cannot make progress without the user (missing access, a decision only \
the user can make, repeated failures with no new approach).\n\
- \"continue\": otherwise.\n\
Answer with one JSON object and nothing else: {\"verdict\": \"done\"|\"continue\"|\"blocked\", \
\"reason\": \"one sentence\", \"next\": \"the next concrete step, when continuing\"}.";

/// What the check decided.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum VerdictKind {
    Done,
    Continue,
    Blocked,
}

impl VerdictKind {
    pub(crate) fn as_str(&self) -> &'static str {
        match self {
            Self::Done => "done",
            Self::Continue => "continue",
            Self::Blocked => "blocked",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Verdict {
    pub(crate) kind: VerdictKind,
    pub(crate) reason: String,
    pub(crate) next: Option<String>,
}

/// Why a finished turn got its verdict.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Reason {
    /// Found by the server, so clients can translate it.
    Known(GoalReason),
    /// Written by the model that ran the check.
    Written(String),
}

fn clip_tail(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text.to_string();
    }
    let tail: String = text.chars().skip(count - max).collect();
    format!("…{tail}")
}

/// The user message for the check.
pub(crate) fn user_prompt(
    goal: &SessionGoal,
    exchange: &str,
    validation: Option<&Validation>,
) -> String {
    let criteria = goal
        .criteria
        .as_deref()
        .unwrap_or("(none given: judge whether the objective is achieved)");
    let mut prompt = format!(
        "Goal: {}\nCompletion criteria: {criteria}\nTurn {}{}.\n\nLatest turn:\n{}",
        goal.objective,
        goal.turns_used,
        goal.budget_suffix(),
        clip_tail(exchange, MAX_EXCHANGE_CHARS)
    );
    if let Some(validation) = validation {
        prompt.push_str(&format!("\n\n{}", validation.report()));
    }
    prompt
}

/// Read the check's answer. Models wrap JSON in prose or code fences, so
/// this takes the outermost object; anything unreadable is an error.
pub(crate) fn parse_verdict(raw: &str) -> Result<Verdict, String> {
    let start = raw
        .find('{')
        .ok_or("no JSON object in the check's answer")?;
    let end = raw
        .rfind('}')
        .ok_or("no JSON object in the check's answer")?;
    if end < start {
        return Err("no JSON object in the check's answer".into());
    }
    let value: serde_json::Value =
        serde_json::from_str(&raw[start..=end]).map_err(|error| error.to_string())?;
    let kind = match value
        .get("verdict")
        .and_then(serde_json::Value::as_str)
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("done") => VerdictKind::Done,
        Some("blocked") => VerdictKind::Blocked,
        Some("continue") => VerdictKind::Continue,
        other => return Err(format!("unknown verdict: {other:?}")),
    };
    let text = |key: &str| {
        value
            .get(key)
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(String::from)
    };
    Ok(Verdict {
        kind,
        reason: text("reason").unwrap_or_default(),
        next: text("next"),
    })
}

/// The message that starts the next goal turn. A failed validation command
/// is reported with its output so the agent can fix what it found.
pub(crate) fn continuation_message(
    goal: &SessionGoal,
    next: Option<&str>,
    failed: Option<&Validation>,
) -> String {
    let mut message = format!(
        "[Goal, turn {}{}] Keep working toward the goal: {}",
        goal.turns_used + 1,
        goal.budget_suffix(),
        goal.objective
    );
    if let Some(criteria) = &goal.criteria {
        message.push_str(&format!("\nDone when: {criteria}"));
    }
    if let Some(failed) = failed {
        message.push_str(&format!("\n{}", failed.report()));
    }
    if let Some(next) = next {
        message.push_str(&format!("\nSuggested next step: {next}"));
    }
    message.push_str("\nIf you cannot go further without me, say what you need and stop.");
    message
}

/// A goal turn: the text the agent reads, and the origin the web UI shows
/// in its place.
pub(crate) struct GoalTurn {
    pub(crate) text: String,
    pub(crate) origin: MessageOrigin,
}

/// The next goal turn, with its message and its origin.
pub(crate) fn continuation(
    goal: &SessionGoal,
    next: Option<&str>,
    failed: Option<&Validation>,
) -> GoalTurn {
    GoalTurn {
        text: continuation_message(goal, next, failed),
        origin: turn_origin(goal, GoalTurnPhase::Continue, next, failed),
    }
}

/// The first goal turn, with its message and its origin.
pub(crate) fn kickoff(goal: &SessionGoal) -> GoalTurn {
    GoalTurn {
        text: kickoff_message(goal),
        origin: turn_origin(goal, GoalTurnPhase::Start, None, None),
    }
}

fn turn_origin(
    goal: &SessionGoal,
    phase: GoalTurnPhase,
    next: Option<&str>,
    failed: Option<&Validation>,
) -> MessageOrigin {
    MessageOrigin::Goal(GoalTurnNotice {
        phase,
        objective: goal.objective.clone(),
        turn: goal.turns_used + 1,
        max_turns: goal.max_turns,
        reason: match phase {
            GoalTurnPhase::Start => None,
            GoalTurnPhase::Continue => goal.last_reason.clone(),
        },
        reason_code: match phase {
            GoalTurnPhase::Start => None,
            GoalTurnPhase::Continue => goal.last_reason_code.clone(),
        },
        next_step: next.map(String::from),
        failed_check: failed.map(|run| run.command.clone()),
    })
}

/// The message that starts a goal.
pub(crate) fn kickoff_message(goal: &SessionGoal) -> String {
    let budget = goal
        .max_turns
        .map(|turns| format!(" (budget: {turns} turns)"))
        .unwrap_or_default();
    let mut message = format!(
        "[Goal] {}\nWork toward this across turns; after each turn a check decides whether \
         to continue{budget}.",
        goal.objective
    );
    if let Some(criteria) = &goal.criteria {
        message.push_str(&format!("\nDone when: {criteria}"));
    }
    if let Some(command) = &goal.check_command {
        message.push_str(&format!(
            "\nAfter each turn `{command}` runs first; the goal is not done until it passes."
        ));
    }
    message
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {super::*, antre_sessions::goals::GoalStatus};

    fn goal() -> SessionGoal {
        SessionGoal {
            session_key: "main".into(),
            objective: "make CI green".into(),
            criteria: Some("all checks pass".into()),
            status: GoalStatus::Active,
            max_turns: Some(5),
            turns_used: 2,
            created_at_ms: 0,
            updated_at_ms: 0,
            last_reason: None,
            last_reason_code: None,
            check_command: None,
        }
    }

    #[test]
    fn verdicts_are_read_from_wrapped_json() {
        let verdict = parse_verdict(
            "Sure:\n```json\n{\"verdict\": \"Continue\", \"reason\": \"two failures left\", \"next\": \"fix lint\"}\n```",
        )
        .unwrap();
        assert_eq!(verdict, Verdict {
            kind: VerdictKind::Continue,
            reason: "two failures left".into(),
            next: Some("fix lint".into()),
        });
        let done = parse_verdict(r#"{"verdict":"done","reason":"green","next":""}"#).unwrap();
        assert_eq!(done.kind, VerdictKind::Done);
        assert_eq!(done.next, None);
    }

    #[test]
    fn unreadable_answers_are_errors() {
        assert!(parse_verdict("I think it's done").is_err());
        assert!(parse_verdict(r#"{"verdict":"maybe"}"#).is_err());
        assert!(parse_verdict("} {").is_err());
    }

    #[test]
    fn prompts_carry_the_goal_and_the_turn() {
        let goal = goal();
        let prompt = user_prompt(&goal, &"x".repeat(MAX_EXCHANGE_CHARS + 10), None);
        assert!(prompt.starts_with(
            "Goal: make CI green\nCompletion criteria: all checks pass\nTurn 2 of 5."
        ));
        assert!(prompt.contains('…'));

        let next = continuation_message(&goal, Some("rerun the tests"), None);
        assert!(
            next.starts_with("[Goal, turn 3 of 5] Keep working toward the goal: make CI green")
        );
        assert!(next.contains("Done when: all checks pass"));
        assert!(next.contains("Suggested next step: rerun the tests"));

        let kickoff = kickoff_message(&goal);
        assert!(kickoff.starts_with("[Goal] make CI green"));
        assert!(kickoff.contains("budget: 5 turns"));
        assert!(!kickoff.contains("runs first"));
    }

    #[test]
    fn goal_turns_carry_what_the_transcript_shows() {
        let mut goal = goal();
        goal.last_reason = Some("two checks still fail".into());
        let turn = continuation(&goal, Some("rerun the tests"), None);
        assert!(turn.text.starts_with("[Goal, turn 3 of 5]"));
        let MessageOrigin::Goal(notice) = turn.origin else {
            panic!("expected a goal origin");
        };
        assert_eq!(notice.phase, GoalTurnPhase::Continue);
        assert_eq!(notice.objective, "make CI green");
        assert_eq!((notice.turn, notice.max_turns), (3, Some(5)));
        assert_eq!(notice.reason.as_deref(), Some("two checks still fail"));
        assert_eq!(notice.next_step.as_deref(), Some("rerun the tests"));
        assert_eq!(notice.failed_check, None);

        let MessageOrigin::Goal(start) = kickoff(&goal).origin else {
            panic!("expected a goal origin");
        };
        assert_eq!(start.phase, GoalTurnPhase::Start);
        assert_eq!(start.reason, None);
    }

    #[test]
    fn goals_without_a_budget_name_no_limit() {
        let mut goal = goal();
        goal.max_turns = None;
        assert!(user_prompt(&goal, "done", None).contains("\nTurn 2.\n"));
        assert!(continuation_message(&goal, None, None).starts_with("[Goal, turn 3] Keep working"));
        let kickoff = kickoff_message(&goal);
        assert!(!kickoff.contains("budget"));
        assert!(kickoff.contains("decides whether to continue."));
    }

    #[test]
    fn validation_results_reach_the_check_and_the_agent() {
        use super::super::validation::{Outcome, Validation};

        let mut goal = goal();
        goal.check_command = Some("cargo test".into());
        assert!(kickoff_message(&goal).contains("`cargo test` runs first"));

        let passed = Validation {
            command: "cargo test".into(),
            outcome: Outcome::Passed,
            output: "test result: ok".into(),
        };
        let prompt = user_prompt(&goal, "did it", Some(&passed));
        assert!(prompt.contains("`cargo test` passed"));
        assert!(prompt.contains("test result: ok"));

        let failed = Validation {
            outcome: Outcome::Failed { exit_code: 101 },
            output: "1 failed".into(),
            ..passed
        };
        let next = continuation_message(&goal, None, Some(&failed));
        assert!(next.contains("failed (exit 101)"));
        let MessageOrigin::Goal(notice) = continuation(&goal, None, Some(&failed)).origin else {
            panic!("expected a goal origin");
        };
        assert_eq!(notice.failed_check.as_deref(), Some("cargo test"));
        assert!(next.contains("```\n1 failed\n```"));
    }
}
