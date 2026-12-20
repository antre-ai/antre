//! `questions.*` RPC methods: the web chat's answers to agent questions and
//! MCP elicitation forms.

use {
    super::*,
    crate::web_questions::{self, AnswerParams, Answerer, ListParams},
};

fn parse<T: serde::de::DeserializeOwned>(params: &serde_json::Value) -> Result<T, ErrorShape> {
    serde_json::from_value(params.clone())
        .map_err(|error| ErrorShape::new(error_codes::INVALID_REQUEST, error.to_string()))
}

pub(super) fn register(reg: &mut MethodRegistry) {
    reg.register(
        "questions.list",
        Box::new(|ctx| {
            Box::pin(async move {
                let params: ListParams = parse(&ctx.params)?;
                let questions = web_questions::visible(
                    &ctx.state,
                    params.session_key.as_deref(),
                    &ctx.client_scopes,
                );
                Ok(serde_json::json!({ "questions": questions }))
            })
        }),
    );
    reg.register(
        "questions.answer",
        Box::new(|ctx| {
            Box::pin(async move {
                let params: AnswerParams = parse(&ctx.params)?;
                let answerer = Answerer {
                    caller: ctx.caller,
                    conn_id: &ctx.client_conn_id,
                };
                let outcome = web_questions::answer(&ctx.state, &answerer, params)
                    .await
                    .map_err(|message| ErrorShape::new(error_codes::INVALID_REQUEST, message))?;
                Ok(serde_json::json!({ "ok": true, "outcome": outcome }))
            })
        }),
    );
}
