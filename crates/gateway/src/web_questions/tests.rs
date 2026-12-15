#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    antre_mcp::ElicitationSchema,
    antre_tools::ask_user::UserAsker,
    serde_json::{Value, json},
    tokio::sync::mpsc,
};

use {
    super::*,
    crate::{
        channel_prompts::GatewayUserAsker,
        state::tests::{mock_client, test_state},
    },
};

const SESSION: &str = "session:web";
const CONN: &str = "conn-1";

fn ask_body(options: &[&str], allow_free_text: bool) -> QuestionBody {
    QuestionBody::Ask {
        question: "Which branch?".into(),
        options: options.iter().map(|option| (*option).to_string()).collect(),
        allow_free_text,
    }
}

fn schema(value: Value) -> ElicitationSchema {
    serde_json::from_value(value).unwrap()
}

fn elicitation_body() -> QuestionBody {
    QuestionBody::Elicitation {
        server: "forms".into(),
        message: "How old?".into(),
        schema: schema(json!({
            "properties": {"age": {"type": "integer", "minimum": 0}},
            "required": ["age"]
        })),
    }
}

fn question(options: &[&str]) -> UserQuestion {
    serde_json::from_value(json!({"question": " Which branch? ", "options": options})).unwrap()
}

fn content(value: Value) -> serde_json::Map<String, Value> {
    value.as_object().unwrap().clone()
}

/// A state with one browser client that has `active` open.
async fn state_with_client(active: &str) -> (Arc<GatewayState>, mpsc::Receiver<String>) {
    let state = test_state();
    let (client, rx) = mock_client(CONN);
    state.register_client(client).await;
    state
        .client_registry
        .write()
        .await
        .active_sessions
        .insert(CONN.into(), active.into());
    (state, rx)
}

fn events(rx: &mut mpsc::Receiver<String>) -> Vec<(String, Value)> {
    let mut seen = Vec::new();
    while let Ok(frame) = rx.try_recv() {
        let frame: Value = serde_json::from_str(&frame).unwrap();
        if let Some(event) = frame["event"].as_str() {
            seen.push((event.to_string(), frame["payload"].clone()));
        }
    }
    seen
}

fn web(conn_id: &str) -> Answerer<'_> {
    Answerer {
        caller: Caller::Interactive,
        conn_id,
    }
}

fn params(id: &str, reply: Value) -> AnswerParams {
    serde_json::from_value(json!({"id": id, "sessionKey": SESSION, "reply": reply})).unwrap()
}

async fn wait_pending(state: &GatewayState) -> WebQuestion {
    loop {
        if let Some(question) = state.web_questions.list(None).pop() {
            return question;
        }
        tokio::task::yield_now().await;
    }
}

#[test]
fn ask_replies_must_fit_the_offered_choices() {
    let closed = ask_body(&["main", "dev"], false);
    assert_eq!(
        decide(&closed, QuestionReply::Choice { index: 1 }),
        Ok(Resolution::Ask(UserAnswer::Chose {
            option_index: 1,
            answer: "dev".into()
        }))
    );
    assert!(decide(&closed, QuestionReply::Choice { index: 2 }).is_err());
    assert!(
        decide(&closed, QuestionReply::Text { text: "qa".into() })
            .unwrap_err()
            .contains("only takes one of its options")
    );
    assert!(decide(&closed, QuestionReply::Decline).is_err());
    assert!(
        decide(&closed, QuestionReply::Form {
            content: content(json!({}))
        })
        .is_err()
    );
    assert_eq!(
        decide(&closed, QuestionReply::Cancel),
        Ok(Resolution::Ask(UserAnswer::Cancelled))
    );

    let open = ask_body(&[], true);
    assert_eq!(
        decide(&open, QuestionReply::Text {
            text: "  release  ".into()
        }),
        Ok(Resolution::Ask(UserAnswer::Answered {
            answer: "release".into()
        }))
    );
    assert!(decide(&open, QuestionReply::Text { text: "  ".into() }).is_err());
    let too_long = "x".repeat(MAX_ANSWER_CHARS + 1);
    assert!(decide(&open, QuestionReply::Text { text: too_long }).is_err());
}

#[test]
fn elicitation_replies_are_checked_against_the_schema() {
    let body = elicitation_body();
    assert_eq!(
        decide(&body, QuestionReply::Form {
            content: content(json!({"age": 36}))
        }),
        Ok(Resolution::Elicit(ElicitResult::accept(content(
            json!({"age": 36})
        ))))
    );
    for invalid in [
        json!({}),
        json!({"age": "old"}),
        json!({"age": -1}),
        json!({"age": 1, "x": 2}),
    ] {
        assert!(
            decide(&body, QuestionReply::Form {
                content: content(invalid.clone())
            })
            .is_err(),
            "{invalid}"
        );
    }
    assert_eq!(
        decide(&body, QuestionReply::Decline).map(|r| r.outcome()),
        Ok(QuestionOutcome::Declined)
    );
    assert_eq!(
        decide(&body, QuestionReply::Cancel).map(|r| r.outcome()),
        Ok(QuestionOutcome::Cancelled)
    );
    assert!(decide(&body, QuestionReply::Choice { index: 0 }).is_err());
    assert!(decide(&body, QuestionReply::Text { text: "36".into() }).is_err());
}

#[test]
fn questions_serialize_with_a_kind_tag_and_camel_case_fields() {
    let question = WebQuestion {
        id: "q1".into(),
        session_key: Some(SESSION.into()),
        expires_at_ms: 42,
        body: ask_body(&["a"], true),
    };
    let value = serde_json::to_value(&question).unwrap();
    assert_eq!(value["kind"], "ask");
    assert_eq!(value["sessionKey"], SESSION);
    assert_eq!(value["expiresAtMs"], 42);
    assert_eq!(value["allowFreeText"], true);
    let reply: QuestionReply =
        serde_json::from_value(json!({"type": "choice", "index": 0})).unwrap();
    assert_eq!(reply, QuestionReply::Choice { index: 0 });
    assert!(serde_json::from_value::<QuestionReply>(json!({"type": "approve"})).is_err());
}

#[tokio::test]
async fn a_web_answer_reaches_the_asker_and_is_announced() {
    let (state, mut rx) = state_with_client(SESSION).await;
    let (guard, answer_rx) = open_ask(
        &state,
        SESSION,
        &question(&["main", "dev"]),
        Duration::from_secs(60),
    )
    .await;
    let id = guard.id().to_string();
    let listed = state.web_questions.list(Some(SESSION));
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].body, QuestionBody::Ask {
        question: "Which branch?".into(),
        options: vec!["main".into(), "dev".into()],
        allow_free_text: false,
    });
    assert!(state.web_questions.list(Some("other")).is_empty());

    let outcome = answer(
        &state,
        &web(CONN),
        params(&id, json!({"type": "choice", "index": 1})),
    )
    .await
    .unwrap();
    assert_eq!(outcome, QuestionOutcome::Answered);
    assert_eq!(answer_rx.await.unwrap(), UserAnswer::Chose {
        option_index: 1,
        answer: "dev".into()
    });
    guard.close(QuestionOutcome::Answered).await;

    let seen = events(&mut rx);
    let names: Vec<_> = seen.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, [REQUESTED_EVENT, RESOLVED_EVENT]);
    assert_eq!(seen[0].1["id"], id.as_str());
    assert_eq!(seen[1].1["outcome"], "answered");
    assert!(state.web_questions.list(None).is_empty());

    let again = answer(&state, &web(CONN), params(&id, json!({"type": "cancel"}))).await;
    assert!(again.unwrap_err().contains("no longer waiting"));
}

#[tokio::test]
async fn only_a_browser_with_the_session_open_may_answer() {
    let (state, _rx) = state_with_client("session:other").await;
    let (guard, _answer_rx) =
        open_ask(&state, SESSION, &question(&[]), Duration::from_secs(60)).await;
    let id = guard.id().to_string();
    let reply = || params(&id, json!({"type": "text", "text": "hi"}));

    let api_key = Answerer {
        caller: Caller::ApiKey,
        conn_id: CONN,
    };
    assert!(
        answer(&state, &api_key, reply())
            .await
            .unwrap_err()
            .contains("API key")
    );
    assert!(
        answer(&state, &web(CONN), reply())
            .await
            .unwrap_err()
            .contains("Open the session")
    );
    let mut wrong_session = reply();
    wrong_session.session_key = Some("session:other".into());
    assert!(
        answer(&state, &web(CONN), wrong_session)
            .await
            .unwrap_err()
            .contains("another session")
    );
    assert_eq!(state.web_questions.list(None).len(), 1);

    state
        .client_registry
        .write()
        .await
        .active_sessions
        .insert(CONN.into(), SESSION.into());
    let invalid = params(&id, json!({"type": "choice", "index": 0}));
    assert!(answer(&state, &web(CONN), invalid).await.is_err());
    assert_eq!(
        state.web_questions.list(None).len(),
        1,
        "invalid answers keep it open"
    );
    assert_eq!(
        answer(&state, &web(CONN), reply()).await,
        Ok(QuestionOutcome::Answered)
    );
}

#[tokio::test]
async fn a_dropped_asker_cancels_its_question() {
    let (state, mut rx) = state_with_client(SESSION).await;
    let (guard, _answer_rx) =
        open_ask(&state, SESSION, &question(&[]), Duration::from_secs(60)).await;
    drop(guard);
    assert!(state.web_questions.list(None).is_empty());
    let resolved = loop {
        if let Some(event) = events(&mut rx)
            .into_iter()
            .find(|(name, _)| name == RESOLVED_EVENT)
        {
            break event;
        }
        tokio::task::yield_now().await;
    };
    assert_eq!(resolved.1["outcome"], "cancelled");
}

#[tokio::test]
async fn stopping_the_run_cancels_the_sessions_questions() {
    let (state, mut rx) = state_with_client(SESSION).await;
    let (_ask_guard, answer_rx) =
        open_ask(&state, SESSION, &question(&[]), Duration::from_secs(60)).await;
    let store = Arc::new(PendingElicitations::new(Duration::from_secs(60)));
    let (view, elicit_rx) = store
        .create(
            "forms",
            Some(SESSION),
            "How old?",
            ElicitationSchema::default(),
        )
        .await;
    let _elicit_guard = open_elicitation(&state, &view, Arc::clone(&store)).await;
    let (_other_guard, _other_rx) = open_ask(
        &state,
        "session:other",
        &question(&[]),
        Duration::from_secs(60),
    )
    .await;
    events(&mut rx);

    cancel_session(&state, SESSION).await;
    assert_eq!(answer_rx.await.unwrap(), UserAnswer::Cancelled);
    assert_eq!(
        store.wait(&view.id, elicit_rx).await.action,
        ElicitAction::Cancel
    );
    let remaining = state.web_questions.list(None);
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].session_key.as_deref(), Some("session:other"));
    let outcomes: Vec<_> = events(&mut rx)
        .into_iter()
        .map(|(_, payload)| payload["outcome"].clone())
        .collect();
    assert_eq!(outcomes, [json!("cancelled"), json!("cancelled")]);
}

#[tokio::test]
async fn elicitation_forms_resolve_the_mcp_store() {
    let (state, _rx) = state_with_client(SESSION).await;
    let store = Arc::new(PendingElicitations::new(Duration::from_secs(60)));
    let body_schema = schema(json!({"properties": {"age": {"type": "integer"}}}));
    let (view, elicit_rx) = store
        .create("forms", Some(SESSION), "How old?", body_schema)
        .await;
    let guard = open_elicitation(&state, &view, Arc::clone(&store)).await;
    assert_eq!(guard.id(), view.id);
    let listed = serde_json::to_value(state.web_questions.list(Some(SESSION))).unwrap();
    assert_eq!(listed[0]["kind"], "elicitation");
    assert_eq!(listed[0]["server"], "forms");
    assert_eq!(listed[0]["schema"]["properties"]["age"]["type"], "integer");

    let bad = params(&view.id, json!({"type": "form", "content": {"age": "old"}}));
    assert!(answer(&state, &web(CONN), bad).await.is_err());
    let good = params(&view.id, json!({"type": "form", "content": {"age": 7}}));
    assert_eq!(
        answer(&state, &web(CONN), good).await,
        Ok(QuestionOutcome::Answered)
    );
    let result = store.wait(&view.id, elicit_rx).await;
    assert_eq!(result.content.unwrap()["age"], json!(7));
}

#[tokio::test]
async fn questions_outside_a_session_show_everywhere() {
    let (state, _rx) = state_with_client("session:any").await;
    let store = Arc::new(PendingElicitations::new(Duration::from_secs(60)));
    let (view, _elicit_rx) = store
        .create("forms", None, "Ready?", ElicitationSchema::default())
        .await;
    let _guard = open_elicitation(&state, &view, Arc::clone(&store)).await;
    assert_eq!(state.web_questions.list(Some("session:any")).len(), 1);
    assert_eq!(pending_json(&state, "session:x")[0]["id"], view.id.as_str());
    let reply: AnswerParams =
        serde_json::from_value(json!({"id": view.id, "reply": {"type": "decline"}})).unwrap();
    assert_eq!(
        answer(&state, &web(CONN), reply).await,
        Ok(QuestionOutcome::Declined)
    );
}

#[tokio::test]
async fn the_ask_user_tool_waits_for_the_web_card() {
    let (state, _rx) = state_with_client(SESSION).await;
    let asker = GatewayUserAsker::new(Arc::clone(&state));
    let task = tokio::spawn(async move { asker.ask(SESSION, &question(&[])).await });
    let pending = wait_pending(&state).await;
    answer(
        &state,
        &web(CONN),
        params(&pending.id, json!({"type": "text", "text": "Ada"})),
    )
    .await
    .unwrap();
    assert_eq!(task.await.unwrap().unwrap(), UserAnswer::Answered {
        answer: "Ada".into()
    });
    assert!(state.web_questions.list(None).is_empty());
}

#[tokio::test]
async fn unanswered_web_questions_time_out() {
    let (state, mut rx) = state_with_client(SESSION).await;
    let asker = GatewayUserAsker::with_timeout(Arc::clone(&state), Duration::from_millis(20));
    assert_eq!(
        asker.ask(SESSION, &question(&[])).await.unwrap(),
        UserAnswer::TimedOut
    );
    assert!(state.web_questions.list(None).is_empty());
    let resolved = events(&mut rx).pop().unwrap();
    assert_eq!(resolved.0, RESOLVED_EVENT);
    assert_eq!(resolved.1["outcome"], "timed_out");
}

#[tokio::test]
async fn cron_sessions_are_not_asked() {
    let state = test_state();
    let asker = GatewayUserAsker::new(Arc::clone(&state));
    let error = asker.ask("cron:nightly", &question(&[])).await.unwrap_err();
    assert!(error.to_string().contains("nobody watches"));
    assert!(state.web_questions.list(None).is_empty());
}
