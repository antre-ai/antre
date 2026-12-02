//! Tools that shape how a session reads in the web UI: chapter markers, the
//! end-of-turn "next step" box and proposals to start a separate session.
//! They change no state; the UI renders their calls from the history.

use {
    antre_agents::tool_registry::AgentTool,
    async_trait::async_trait,
    serde::{Deserialize, Serialize},
    serde_json::{Value, json},
};

use crate::error::Error;

const MAX_TITLE_CHARS: usize = 80;
const MAX_RECAP_CHARS: usize = 400;
const MAX_ASK_CHARS: usize = 120;
const MAX_LABEL_CHARS: usize = 24;
const MAX_BRIEF_CHARS: usize = 8_000;
const MAX_ACTIONS: usize = 2;

fn required(value: Option<String>, field: &str, max_chars: usize) -> Result<String, Error> {
    let value = value.as_deref().map(str::trim).unwrap_or_default();
    if value.is_empty() {
        return Err(Error::message(format!("missing '{field}'")));
    }
    if value.chars().count() > max_chars {
        return Err(Error::message(format!(
            "'{field}' is longer than {max_chars} characters"
        )));
    }
    Ok(value.to_string())
}

fn optional(value: Option<String>, field: &str, max_chars: usize) -> Result<Option<String>, Error> {
    match value.as_deref().map(str::trim) {
        None | Some("") => Ok(None),
        Some(_) => required(value, field, max_chars).map(Some),
    }
}

fn parse<T: for<'de> Deserialize<'de>>(params: Value) -> Result<T, Error> {
    serde_json::from_value(params)
        .map_err(|error| Error::message(format!("invalid arguments: {error}")))
}

#[derive(Deserialize)]
struct ChapterParams {
    title: Option<String>,
    summary: Option<String>,
}

/// Marks the start of a new phase of the work.
pub struct MarkChapterTool;

#[async_trait]
impl AgentTool for MarkChapterTool {
    fn name(&self) -> &str {
        "mark_chapter"
    }

    fn description(&self) -> &str {
        "Mark the start of a new chapter of this session, shown to the user as a divider \
         in the conversation and an entry in its table of contents. Call it when the work \
         moves to a meaningfully different phase (exploration done, implementation starts, \
         verification starts, the user changes subject), not for every step: a session \
         usually has 3 to 8 chapters. Do not mark the very start of the session."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "required": ["title"],
            "properties": {
                "title": {
                    "type": "string",
                    "description": "Short noun phrase, under 40 characters, e.g. \"Auth bug fix\"."
                },
                "summary": {
                    "type": "string",
                    "description": "Optional one-line summary of what the chapter covers."
                }
            }
        })
    }

    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let params: ChapterParams = parse(params)?;
        let title = required(params.title, "title", MAX_TITLE_CHARS)?;
        let summary = optional(params.summary, "summary", MAX_RECAP_CHARS)?;
        Ok(json!({ "title": title, "summary": summary }))
    }
}

/// An app action a "next step" button can trigger instead of replying.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NextStepAction {
    /// Open the session's changes to review and commit them.
    Commit,
    /// Open the session's changes to push the branch and open a pull request.
    CreatePr,
}

#[derive(Debug, Deserialize, Serialize)]
struct NextStepButton {
    label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    action: Option<NextStepAction>,
}

#[derive(Deserialize)]
struct WrapUpParams {
    recap: Option<String>,
    ask: Option<String>,
    #[serde(default)]
    actions: Vec<NextStepButton>,
}

/// Ends a turn with a recap and, when something waits on the user, one
/// question with one or two buttons.
pub struct WrapUpTool;

#[async_trait]
impl AgentTool for WrapUpTool {
    fn name(&self) -> &str {
        "wrap_up"
    }

    fn description(&self) -> &str {
        "Fill the \"next step\" box shown under your last message when this turn's work \
         is done: call it once, at the end of a turn in which you changed files, ran \
         commands or did multi-step work, before your closing message. `recap` says in \
         two or three short sentences what is now true and what is not done or not \
         verified. Only when the next move is the user's decision, add `ask` (one short \
         question, no recommendation) and `actions`: one or two buttons, your \
         recommendation first. A button without `action` sends its label back to you as \
         the user's reply; `action: \"commit\"` or `\"create_pr\"` opens the session's \
         changes so the user can commit or open a pull request. Skip this tool for short \
         answers and plain conversation."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "required": ["recap"],
            "properties": {
                "recap": {
                    "type": "string",
                    "description": "What is now true and where it stands, in two or three short sentences."
                },
                "ask": {
                    "type": "string",
                    "description": "One short question when the next move is the user's call."
                },
                "actions": {
                    "type": "array",
                    "maxItems": MAX_ACTIONS,
                    "description": "Buttons answering `ask`, recommendation first.",
                    "items": {
                        "type": "object",
                        "required": ["label"],
                        "properties": {
                            "label": {
                                "type": "string",
                                "description": "One to three words, e.g. \"Yes, fix it\"."
                            },
                            "action": {
                                "type": "string",
                                "enum": ["commit", "create_pr"],
                                "description": "An app action instead of a reply."
                            }
                        }
                    }
                }
            }
        })
    }

    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let params: WrapUpParams = parse(params)?;
        let recap = required(params.recap, "recap", MAX_RECAP_CHARS)?;
        let ask = optional(params.ask, "ask", MAX_ASK_CHARS)?;
        if params.actions.len() > MAX_ACTIONS {
            return Err(Error::message(format!("at most {MAX_ACTIONS} actions")).into());
        }
        if ask.is_none() && !params.actions.is_empty() {
            return Err(Error::message("actions need an 'ask' question").into());
        }
        let actions = params
            .actions
            .into_iter()
            .map(|button| {
                Ok(NextStepButton {
                    label: Some(required(button.label, "label", MAX_LABEL_CHARS)?),
                    action: button.action,
                })
            })
            .collect::<Result<Vec<_>, Error>>()?;
        Ok(json!({ "recap": recap, "ask": ask, "actions": actions }))
    }
}

#[derive(Deserialize)]
struct ProposalParams {
    title: Option<String>,
    brief: Option<String>,
}

/// Proposes a separate session for a self-contained follow-up. Nothing
/// starts until the user starts it from the card.
pub struct ProposeSessionTool;

#[async_trait]
impl AgentTool for ProposeSessionTool {
    fn name(&self) -> &str {
        "propose_session"
    }

    fn description(&self) -> &str {
        "Propose starting a separate session for a self-contained follow-up you noticed \
         (work outside this task, a fix spotted in passing, a next task better started \
         fresh). The user sees a card and starts the session with one click; nothing runs \
         until then. The new session is linked to this one and receives `brief` as its \
         first message, without this conversation, so the brief must stand on its own: \
         the task, the files or area, what done looks like. Not for work you are about to \
         do here anyway, and at most three proposals per turn."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "required": ["title", "brief"],
            "properties": {
                "title": {
                    "type": "string",
                    "description": "Under 60 characters; names the task."
                },
                "brief": {
                    "type": "string",
                    "description": "Self-contained instructions for the new session."
                }
            }
        })
    }

    async fn execute(&self, params: Value) -> anyhow::Result<Value> {
        let params: ProposalParams = parse(params)?;
        let title = required(params.title, "title", MAX_TITLE_CHARS)?;
        let brief = required(params.brief, "brief", MAX_BRIEF_CHARS)?;
        Ok(json!({
            "title": title,
            "brief": brief,
            "status": "proposed: the user starts it from the card",
        }))
    }
}

#[cfg(test)]
#[path = "session_flow_tests.rs"]
mod tests;
