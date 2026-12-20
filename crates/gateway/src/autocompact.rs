//! `/autocompact [auto|<size>]`: how far a conversation grows before it is
//! compacted, saved for the model it runs on. See `docs/src/compaction.md`.

use std::sync::Arc;

use {
    antre_protocol::{ErrorShape, error_codes},
    serde::{Deserialize, Serialize},
    serde_json::{Value, json},
};

use crate::state::GatewayState;

/// Less than this hardly holds the instructions and tools of an agent.
const MIN_TOKENS: u64 = 20_000;
const MAX_TOKENS: u64 = 10_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Command {
    Show,
    /// Back to `chat.compaction.max_context_tokens`.
    Auto,
    Size(u64),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Outcome {
    Shown,
    Set,
    Reset,
}

/// What sets the window; mirrors what `chat.context` reports.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Source {
    Model,
    General,
    Window,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
struct Window {
    model: String,
    tokens: u64,
    source: Source,
}

/// The part of `chat.context` this command reads.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Usage {
    context_window: u64,
    context_window_known: bool,
    compact_threshold: u64,
    auto_compact_window: Option<Window>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Answer {
    outcome: Outcome,
    model: String,
    /// The size asked for, which may be more than the model can read.
    requested: Option<u64>,
    /// How much of the model's window a conversation may fill.
    window: u64,
    source: Source,
    context_window: u64,
    context_window_known: bool,
    /// Size at which the next request makes it compact.
    threshold: u64,
    /// The English sentence the channels send.
    pub(crate) message: String,
}

/// Why `/autocompact` was refused. The web UI writes the sentence of each
/// reason itself; `Other` only has the text of the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub(crate) enum AutocompactError {
    #[error("use /autocompact auto, or a size such as /autocompact 500k")]
    Unreadable,
    #[error("the size must be between {min} and {max} tokens")]
    OutOfRange { min: u64, max: u64 },
    #[error("this conversation has no model to save the size for")]
    NoModel,
    #[serde(skip)]
    #[error("{0}")]
    Other(String),
}

impl From<AutocompactError> for ErrorShape {
    fn from(error: AutocompactError) -> Self {
        let code = match error {
            AutocompactError::Other(_) => error_codes::UNAVAILABLE,
            _ => error_codes::INVALID_REQUEST,
        };
        let mut shape = Self::new(code, error.to_string());
        shape.details = match error {
            AutocompactError::Other(_) => None,
            known => serde_json::to_value(known).ok().map(Box::new),
        };
        shape
    }
}

fn parse(args: &str) -> Result<Command, AutocompactError> {
    let word = args.trim().to_lowercase();
    match word.as_str() {
        "" => return Ok(Command::Show),
        "auto" => return Ok(Command::Auto),
        _ => {},
    }
    let tokens = parse_size(&word).ok_or(AutocompactError::Unreadable)?;
    if !(MIN_TOKENS..=MAX_TOKENS).contains(&tokens) {
        return Err(AutocompactError::OutOfRange {
            min: MIN_TOKENS,
            max: MAX_TOKENS,
        });
    }
    Ok(Command::Size(tokens))
}

/// `500k`, `1.5m`, `300000` or `300_000`.
fn parse_size(word: &str) -> Option<u64> {
    let (number, unit) = match word.strip_suffix('k') {
        Some(number) => (number, 1_000.0),
        None => match word.strip_suffix('m') {
            Some(number) => (number, 1_000_000.0),
            None => (word, 1.0),
        },
    };
    let number: String = number
        .chars()
        .filter(|character| !matches!(character, '_' | ' '))
        .collect();
    if !number
        .chars()
        .all(|character| character.is_ascii_digit() || character == '.')
    {
        return None;
    }
    let number: f64 = number.parse().ok()?;
    Some((number * unit).round() as u64)
}

async fn usage(state: &Arc<GatewayState>, session_key: &str) -> Result<Usage, AutocompactError> {
    let context = state
        .chat()
        .context(json!({ "_session_key": session_key }))
        .await
        .map_err(|error| AutocompactError::Other(error.to_string()))?;
    serde_json::from_value(context["tokenUsage"].clone())
        .map_err(|error| AutocompactError::Other(error.to_string()))
}

/// Run `/autocompact` for the model of a session.
pub(crate) async fn run_command(
    state: &Arc<GatewayState>,
    session_key: &str,
    args: &str,
) -> Result<Answer, AutocompactError> {
    let command = parse(args)?;
    let current = usage(state, session_key).await?;
    let model = current
        .auto_compact_window
        .as_ref()
        .map(|window| window.model.clone())
        .ok_or(AutocompactError::NoModel)?;
    let (outcome, requested) = match command {
        Command::Show => return answer(Outcome::Shown, None, current),
        Command::Auto => (Outcome::Reset, None),
        Command::Size(tokens) => (Outcome::Set, Some(tokens)),
    };
    save(&model, requested)?;
    answer(outcome, requested, usage(state, session_key).await?)
}

fn save(model: &str, tokens: Option<u64>) -> Result<(), AutocompactError> {
    antre_config::update_config(|config| {
        let sizes = &mut config.chat.compaction.max_context_tokens_by_model;
        match tokens {
            Some(tokens) => sizes.insert(model.to_string(), tokens),
            None => sizes.remove(model),
        };
    })
    .map(|_| ())
    .map_err(|error| AutocompactError::Other(error.to_string()))
}

fn answer(
    outcome: Outcome,
    requested: Option<u64>,
    usage: Usage,
) -> Result<Answer, AutocompactError> {
    let window = usage.auto_compact_window.ok_or(AutocompactError::NoModel)?;
    let mut answer = Answer {
        outcome,
        model: window.model,
        requested,
        window: window.tokens,
        source: window.source,
        context_window: usage.context_window,
        context_window_known: usage.context_window_known,
        threshold: usage.compact_threshold,
        message: String::new(),
    };
    answer.message = sentence(&answer);
    Ok(answer)
}

fn sentence(answer: &Answer) -> String {
    let Answer {
        model,
        window,
        threshold,
        context_window,
        ..
    } = answer;
    let first = match answer.outcome {
        Outcome::Shown => "",
        Outcome::Set => "Saved for this model. ",
        Outcome::Reset => "Back to the general setting. ",
    };
    let source = match answer.source {
        Source::Model => "set for this model",
        Source::General => "general setting",
        Source::Window => "the whole window of the model",
    };
    let limited = match answer.requested {
        Some(requested) if requested > *window => {
            format!(" {requested} is more than the model can read.")
        },
        _ => String::new(),
    };
    let known = if answer.context_window_known {
        ""
    } else {
        " (assumed)"
    };
    format!(
        "{first}Auto-compaction window of `{model}`: {window} tokens ({source}). Window of the \
         model: {context_window} tokens{known}. Conversations compact from about {threshold} \
         tokens.{limited}"
    )
}

/// `chat.auto_compact`: `{ sessionKey, command }` → an [`Answer`], with
/// `command` the text after `/autocompact`.
pub(crate) async fn rpc(
    state: &Arc<GatewayState>,
    params: &Value,
) -> Result<Value, AutocompactError> {
    let session_key = params
        .get("sessionKey")
        .and_then(Value::as_str)
        .filter(|key| !key.is_empty())
        .ok_or_else(|| AutocompactError::Other("missing 'sessionKey'".into()))?;
    let command = params
        .get("command")
        .and_then(Value::as_str)
        .unwrap_or_default();
    Ok(json!(run_command(state, session_key, command).await?))
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {
        super::*,
        crate::{auth::resolve_auth, services::GatewayServices},
        antre_service_traits::{ChatService, NoopChatService, ServiceResult},
        async_trait::async_trait,
    };

    /// Reports what the configuration says, as the chat service does.
    struct ConfiguredChat;

    #[async_trait]
    impl ChatService for ConfiguredChat {
        async fn context(&self, _params: Value) -> ServiceResult {
            let compaction = antre_config::discover_and_load().chat.compaction;
            let own = compaction.max_context_tokens_by_model.get("glm-5.1");
            let tokens = own.copied().unwrap_or(compaction.max_context_tokens);
            Ok(json!({ "tokenUsage": {
                "contextWindow": 1_000_000,
                "contextWindowKnown": true,
                "compactThreshold": tokens,
                "autoCompactWindow": {
                    "model": "glm-5.1",
                    "tokens": tokens,
                    "source": if own.is_some() { "model" } else { "general" },
                },
            }}))
        }

        async fn send(&self, params: Value) -> ServiceResult {
            NoopChatService.send(params).await
        }

        async fn abort(&self, params: Value) -> ServiceResult {
            NoopChatService.abort(params).await
        }

        async fn cancel_queued(&self, params: Value) -> ServiceResult {
            NoopChatService.cancel_queued(params).await
        }

        async fn history(&self, params: Value) -> ServiceResult {
            NoopChatService.history(params).await
        }

        async fn inject(&self, params: Value) -> ServiceResult {
            NoopChatService.inject(params).await
        }

        async fn clear(&self, params: Value) -> ServiceResult {
            NoopChatService.clear(params).await
        }

        async fn compact(&self, params: Value) -> ServiceResult {
            NoopChatService.compact(params).await
        }

        async fn raw_prompt(&self, params: Value) -> ServiceResult {
            NoopChatService.raw_prompt(params).await
        }

        async fn full_context(&self, params: Value) -> ServiceResult {
            NoopChatService.full_context(params).await
        }
    }

    #[tokio::test]
    #[allow(clippy::await_holding_lock)]
    async fn a_size_is_saved_for_the_model_until_auto() {
        let _lock = crate::config_override_test_lock();
        let config_dir = tempfile::tempdir().unwrap();
        antre_config::set_config_dir(config_dir.path().to_path_buf());
        let mut services = GatewayServices::noop();
        services.chat = Arc::new(ConfiguredChat);
        let state = GatewayState::new(resolve_auth(None, None), services);
        let sizes = || {
            antre_config::discover_and_load()
                .chat
                .compaction
                .max_context_tokens_by_model
        };

        let set = rpc(&state, &json!({"sessionKey": "main", "command": "300k"})).await;
        let saved = sizes();
        let shown = run_command(&state, "main", "").await;
        let auto = run_command(&state, "main", "auto").await;
        let cleared = sizes();
        let no_session = rpc(&state, &json!({"command": "300k"})).await;
        antre_config::clear_config_dir();

        let set = set.unwrap();
        assert_eq!(set["outcome"], "set");
        assert_eq!(set["window"], 300_000);
        assert_eq!(saved.get("glm-5.1"), Some(&300_000));
        assert_eq!(shown.unwrap().source, Source::Model);
        let auto = auto.unwrap();
        assert_eq!((auto.outcome, auto.window), (Outcome::Reset, 400_000));
        assert!(cleared.is_empty());
        assert!(no_session.is_err());
    }

    fn usage_with(window: Option<(u64, Source)>) -> Usage {
        Usage {
            context_window: 1_000_000,
            context_window_known: true,
            compact_threshold: 300_000,
            auto_compact_window: window.map(|(tokens, source)| Window {
                model: "glm-5.1".into(),
                tokens,
                source,
            }),
        }
    }

    #[test]
    fn sizes_are_read_in_the_usual_spellings() {
        for (text, command) in [
            ("", Command::Show),
            ("  ", Command::Show),
            ("auto", Command::Auto),
            (" AUTO ", Command::Auto),
            ("500k", Command::Size(500_000)),
            ("500K", Command::Size(500_000)),
            ("1m", Command::Size(1_000_000)),
            ("1.5M", Command::Size(1_500_000)),
            ("300000", Command::Size(300_000)),
            ("300_000", Command::Size(300_000)),
            ("300 k", Command::Size(300_000)),
        ] {
            assert_eq!(parse(text), Ok(command), "{text:?}");
        }
    }

    #[test]
    fn other_texts_and_sizes_are_refused() {
        for text in ["off", "k", "-5k", "5e9", "NaN", "inf", "500k now", "1.2.3"] {
            assert_eq!(parse(text), Err(AutocompactError::Unreadable), "{text:?}");
        }
        for text in ["0", "500", "19999", "11m", "99999999999999999999999"] {
            assert!(
                matches!(parse(text), Err(AutocompactError::OutOfRange { .. })),
                "{text:?}"
            );
        }
    }

    #[test]
    fn the_answer_tells_the_two_windows_apart() {
        let usage = usage_with(Some((300_000, Source::Model)));
        let shown = answer(Outcome::Set, Some(300_000), usage.clone()).unwrap();
        assert_eq!(
            shown.message,
            "Saved for this model. Auto-compaction window of `glm-5.1`: 300000 tokens (set for \
             this model). Window of the model: 1000000 tokens. Conversations compact from about \
             300000 tokens."
        );
        let wire = serde_json::to_value(&shown).unwrap();
        assert_eq!(wire["outcome"], "set");
        assert_eq!(wire["source"], "model");
        assert_eq!(wire["contextWindow"], 1_000_000);

        let beyond = answer(Outcome::Set, Some(2_000_000), usage).unwrap();
        assert!(beyond.message.ends_with("more than the model can read."));
        assert_eq!(
            answer(Outcome::Shown, None, usage_with(None)),
            Err(AutocompactError::NoModel)
        );
    }

    #[test]
    fn a_refusal_carries_its_limits() {
        let shape = ErrorShape::from(parse("5k").unwrap_err());
        assert_eq!(
            shape.details.map(|details| *details),
            Some(json!({ "reason": "out_of_range", "min": 20_000, "max": 10_000_000 }))
        );
    }
}
