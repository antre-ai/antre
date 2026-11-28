//! Turning a user's reply into what to do with the waiting request. Pure, so
//! every prompt kind is tested without a gateway.

use std::sync::Arc;

use {
    antre_channels::{ChannelPrompt, PromptReply},
    antre_mcp::{ElicitationChoices, ElicitationSchema, PendingElicitations},
    antre_tools::ask_user::UserAnswer,
    serde_json::{Map, Value},
    tokio::sync::oneshot,
};

/// The request a channel prompt stands for.
pub(crate) enum PromptHandler {
    /// A tool approval in the shared `ApprovalManager`. Options: allow once,
    /// always allow, deny.
    Approval { request_id: String, command: String },
    /// An MCP elicitation. Options are the choices' labels, then "Decline".
    Elicitation {
        store: Arc<PendingElicitations>,
        id: String,
        server: String,
        schema: ElicitationSchema,
        choices: ElicitationChoices,
    },
    /// An `ask_user` question waiting in the tool call.
    Question {
        options: Vec<String>,
        tx: oneshot::Sender<UserAnswer>,
    },
}

impl PromptHandler {
    pub(crate) fn approval_id(&self) -> Option<&str> {
        match self {
            Self::Approval { request_id, .. } => Some(request_id),
            _ => None,
        }
    }

    pub(crate) fn elicitation_id(&self) -> Option<&str> {
        match self {
            Self::Elicitation { id, .. } => Some(id),
            _ => None,
        }
    }
}

/// What a reply decided.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Decision {
    /// `always` is the web UI's "Always allow": the command (or MCP tool)
    /// stops asking.
    Approve {
        always: bool,
    },
    Deny,
    ElicitAccept(Map<String, Value>),
    ElicitDecline,
    ElicitCancel,
    Question(UserAnswer),
}

/// Read `reply` for `handler`. `Err` carries a message for the user; the
/// prompt stays pending so they can try again.
pub(crate) fn decide(
    prompt: &ChannelPrompt,
    handler: &PromptHandler,
    reply: PromptReply,
) -> Result<Decision, String> {
    match handler {
        PromptHandler::Approval { .. } => Ok(match reply {
            PromptReply::Choice(0) => Decision::Approve { always: false },
            PromptReply::Choice(1) => Decision::Approve { always: true },
            _ => Decision::Deny,
        }),
        PromptHandler::Elicitation {
            schema, choices, ..
        } => match reply {
            PromptReply::Cancel => Ok(Decision::ElicitCancel),
            PromptReply::Choice(index) if index + 1 == prompt.options.len() => {
                Ok(Decision::ElicitDecline)
            },
            PromptReply::Choice(index) => choices
                .answer(index)
                .map(Decision::ElicitAccept)
                .ok_or_else(|| "That option is not available.".to_string()),
            PromptReply::Text(text) => schema
                .answer_from_text(&text)
                .map(Decision::ElicitAccept)
                .map_err(|error| {
                    format!("That answer does not fit: {error}. Try again or reply \"cancel\".")
                }),
        },
        PromptHandler::Question { options, .. } => Ok(Decision::Question(match reply {
            PromptReply::Choice(index) => UserAnswer::Chose {
                option_index: index,
                answer: options.get(index).cloned().unwrap_or_default(),
            },
            PromptReply::Text(answer) => UserAnswer::Answered { answer },
            PromptReply::Cancel => UserAnswer::Cancelled,
        })),
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use std::time::Duration;

    use {
        antre_channels::{PromptKind, PromptOption},
        serde_json::json,
    };

    use super::*;

    fn prompt(options: &[&str]) -> ChannelPrompt {
        ChannelPrompt::new(PromptKind::Question, "q", Duration::from_secs(60)).with_options(
            options
                .iter()
                .map(|label| PromptOption::new(*label))
                .collect(),
        )
    }

    fn elicitation(schema: Value) -> PromptHandler {
        let schema: ElicitationSchema = serde_json::from_value(schema).unwrap();
        PromptHandler::Elicitation {
            store: Arc::new(PendingElicitations::new(Duration::from_secs(5))),
            id: "e1".into(),
            server: "jira".into(),
            choices: schema.choices(),
            schema,
        }
    }

    #[test]
    fn approvals_allow_once_always_or_deny() {
        let handler = PromptHandler::Approval {
            request_id: "r".into(),
            command: "ls".into(),
        };
        let prompt = prompt(&["Allow once", "Always allow", "Deny"]);
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Choice(0)),
            Ok(Decision::Approve { always: false })
        );
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Choice(1)),
            Ok(Decision::Approve { always: true })
        );
        for reply in [PromptReply::Choice(2), PromptReply::Cancel] {
            assert_eq!(decide(&prompt, &handler, reply), Ok(Decision::Deny));
        }
        assert_eq!(handler.approval_id(), Some("r"));
        assert_eq!(handler.elicitation_id(), None);
    }

    #[test]
    fn elicitation_picks_decline_and_typed_answers() {
        let handler = elicitation(json!({"properties": {
            "color": {"type": "string", "enum": ["r", "b"], "enumNames": ["Red", "Blue"]}
        }}));
        let prompt = prompt(&["Red", "Blue", "Decline"]);
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Choice(1)),
            Ok(Decision::ElicitAccept(
                json!({"color": "b"}).as_object().unwrap().clone()
            ))
        );
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Choice(2)),
            Ok(Decision::ElicitDecline)
        );
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Cancel),
            Ok(Decision::ElicitCancel)
        );
        assert_eq!(handler.elicitation_id(), Some("e1"));
    }

    #[test]
    fn invalid_typed_elicitation_answers_keep_the_prompt() {
        let handler = elicitation(json!({"properties": {"age": {"type": "integer"}}}));
        let prompt = prompt(&["Decline"]);
        let error = decide(&prompt, &handler, PromptReply::Text("old".into())).unwrap_err();
        assert!(error.contains("whole number"), "{error}");
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Text("7".into())),
            Ok(Decision::ElicitAccept(
                json!({"age": 7}).as_object().unwrap().clone()
            ))
        );
    }

    #[test]
    fn questions_map_every_reply() {
        let (tx, _rx) = oneshot::channel();
        let handler = PromptHandler::Question {
            options: vec!["main".into(), "dev".into()],
            tx,
        };
        let prompt = prompt(&["main", "dev"]);
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Choice(1)),
            Ok(Decision::Question(UserAnswer::Chose {
                option_index: 1,
                answer: "dev".into()
            }))
        );
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Text("x".into())),
            Ok(Decision::Question(UserAnswer::Answered {
                answer: "x".into()
            }))
        );
        assert_eq!(
            decide(&prompt, &handler, PromptReply::Cancel),
            Ok(Decision::Question(UserAnswer::Cancelled))
        );
    }
}
