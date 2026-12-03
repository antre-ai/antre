//! `POST /v1/responses`.

use std::convert::Infallible;

use {
    axum::{
        Json,
        body::Bytes,
        extract::State,
        http::HeaderMap,
        response::{
            IntoResponse, Response,
            sse::{Event, KeepAlive, Sse},
        },
    },
    futures::{Stream, StreamExt},
};

use crate::{
    access::authenticate,
    convert::responses_prompt,
    dispatch::{record_rejected, start_turn},
    error::ApiError,
    responses_stream::{ResponseBase, ResponsesStreamer, StreamEvent, completed_response},
    routes::{ensure_enabled, parse_body},
    state::ApiState,
    turn::{TurnStream, collect},
    wire::responses::ResponsesRequest,
};

#[cfg_attr(feature = "tracing", tracing::instrument(skip_all))]
pub async fn responses(
    State(state): State<ApiState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    ensure_enabled(&state)?;
    let grant = authenticate(&state, &headers).await?;
    let started = async {
        let request: ResponsesRequest = parse_body(&body)?;
        let prompt = responses_prompt(&request)?;
        let turn = start_turn(
            &state,
            &grant,
            &request.model,
            prompt,
            request.stream,
            &headers,
        )
        .await?;
        Ok::<_, ApiError>((request, turn))
    }
    .await;
    let (request, turn) = started.inspect_err(|_| record_rejected(&state, grant.key_id))?;

    let base = ResponseBase::new(request.model);
    if !request.stream {
        let output = collect(turn).await?;
        return Ok(Json(completed_response(&base, output)).into_response());
    }
    let events = stream_events(base, turn).await?;
    Ok(Sse::new(events)
        .keep_alive(KeepAlive::default())
        .into_response())
}

fn sse(event: &StreamEvent) -> Event {
    Event::default()
        .event(event.name())
        .data(serde_json::to_string(event).unwrap_or_default())
}

/// SSE events of a streamed response; the first turn event is awaited
/// first so early failures keep their HTTP status.
async fn stream_events(
    base: ResponseBase,
    mut turn: TurnStream,
) -> Result<impl Stream<Item = Result<Event, Infallible>>, ApiError> {
    let first = turn.next().await.transpose()?;
    Ok(async_stream::stream! {
        let mut streamer = ResponsesStreamer::new(base);
        for event in streamer.start() {
            yield Ok(sse(&event));
        }
        let mut pending = first;
        loop {
            let event = match pending.take() {
                Some(event) => event,
                None => match turn.next().await {
                    Some(Ok(event)) => event,
                    Some(Err(error)) => {
                        for event in streamer.fail(&error) {
                            yield Ok(sse(&event));
                        }
                        break;
                    },
                    None => break,
                },
            };
            let done = matches!(event, crate::turn::TurnEvent::Finished(_));
            for event in streamer.push(event) {
                yield Ok(sse(&event));
            }
            if done {
                break;
            }
        }
    })
}
