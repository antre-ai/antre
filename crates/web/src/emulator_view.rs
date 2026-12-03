//! Emulators pane: `GET /api/emulators/devices` and the live view
//! `/api/emulators/ws?device=<id>`. Frames are JPEG images in binary
//! messages; identities that may drive a session terminal may also send
//! input (taps, swipes, text, keys) to the device they watch.

use std::{net::SocketAddr, sync::Arc, time::Duration};

use {
    antre_devices::{
        emulators::{DeviceId, Emulators, Input},
        frame::LIVE_MAX_EDGE,
    },
    antre_httpd::AppState,
    axum::{
        Json,
        extract::{
            ConnectInfo, Query, State, WebSocketUpgrade,
            ws::{Message, WebSocket},
        },
        http::HeaderMap,
        response::{IntoResponse, Response},
    },
    futures::{SinkExt, StreamExt, stream::SplitSink},
    serde::Deserialize,
};

use crate::terminal::view_access::Access;

/// Wait after a failed capture before the next try.
const RETRY_DELAY: Duration = Duration::from_secs(1);

#[derive(Debug, Deserialize)]
pub struct ViewQuery {
    device: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Input { input: Input },
}

type Sink = SplitSink<WebSocket, Message>;

async fn send(sink: &mut Sink, value: serde_json::Value) -> bool {
    sink.send(Message::Text(value.to_string().into()))
        .await
        .is_ok()
}

fn emulators(state: &AppState) -> Option<Arc<Emulators>> {
    state.gateway.side_panes.emulators.get().cloned()
}

pub async fn api_emulator_devices_handler(State(state): State<AppState>) -> Response {
    let Some(emulators) = emulators(&state) else {
        return Json(serde_json::json!({ "enabled": false, "devices": [] })).into_response();
    };
    let devices = emulators.devices().await;
    Json(serde_json::json!({
        "enabled": true,
        "available": emulators.availability(),
        "devices": devices,
    }))
    .into_response()
}

/// Apply one client message; `Some(error)` to report back.
async fn handle(
    emulators: &Emulators,
    device: &DeviceId,
    can_control: bool,
    text: &str,
) -> Option<String> {
    let Ok(ClientMessage::Input { input }) = serde_json::from_str::<ClientMessage>(text) else {
        return Some("unknown message".into());
    };
    if !can_control {
        return Some("this login may watch but not control".into());
    }
    emulators
        .input(device, &input)
        .await
        .err()
        .map(|error| error.to_string())
}

async fn stream(
    socket: WebSocket,
    emulators: Arc<Emulators>,
    device: DeviceId,
    can_control: bool,
    interval: Duration,
) {
    let (mut sink, mut incoming) = socket.split();
    if !send(
        &mut sink,
        serde_json::json!({ "type": "ready", "canControl": can_control, "device": device }),
    )
    .await
    {
        return;
    }
    let mut size = (0, 0);
    let mut ticker = tokio::time::interval(interval);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = ticker.tick() => {
                match emulators.screenshot(&device, LIVE_MAX_EDGE).await {
                    Ok(frame) => {
                        if (frame.width, frame.height) != size {
                            size = (frame.width, frame.height);
                            let meta = serde_json::json!({ "type": "size", "width": frame.width, "height": frame.height });
                            if !send(&mut sink, meta).await { return; }
                        }
                        if sink.send(Message::Binary(frame.jpeg.into())).await.is_err() { return; }
                    },
                    Err(error) => {
                        let message = serde_json::json!({ "type": "error", "message": error.to_string() });
                        if !send(&mut sink, message).await { return; }
                        tokio::time::sleep(RETRY_DELAY).await;
                    },
                }
            },
            message = incoming.next() => {
                match message {
                    Some(Ok(Message::Text(text))) => {
                        if let Some(error) = handle(&emulators, &device, can_control, &text).await {
                            let message = serde_json::json!({ "type": "error", "message": error });
                            if !send(&mut sink, message).await { return; }
                        }
                    },
                    Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Binary(_))) => {},
                    _ => return,
                }
            },
        }
    }
}

pub async fn api_emulator_ws_handler(
    ws: WebSocketUpgrade,
    Query(query): Query<ViewQuery>,
    headers: HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    State(state): State<AppState>,
) -> Response {
    let access = match crate::view_socket::authorize(&headers, addr, &state).await {
        Ok(access) => access,
        Err(rejection) => return rejection.into_response(),
    };
    let interval = Duration::from_millis(
        state
            .gateway
            .config()
            .tools
            .emulators
            .frame_interval_ms
            .max(50),
    );
    let emulators = emulators(&state);
    let device = query.device.parse::<DeviceId>();
    ws.on_upgrade(move |mut socket| async move {
        let (Some(emulators), Ok(device)) = (emulators, device) else {
            let _ = socket
                .send(Message::Text(
                    serde_json::json!({ "type": "unavailable" })
                        .to_string()
                        .into(),
                ))
                .await;
            return;
        };
        stream(socket, emulators, device, access == Access::Write, interval).await;
    })
    .into_response()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn only_typed_input_messages_parse() {
        let tap: ClientMessage = serde_json::from_value(
            serde_json::json!({ "type": "input", "input": { "type": "tap", "x": 0.1, "y": 0.2 } }),
        )
        .unwrap();
        assert!(matches!(tap, ClientMessage::Input {
            input: Input::Tap { .. }
        }));
        assert!(
            serde_json::from_value::<ClientMessage>(
                serde_json::json!({ "type": "shell", "command": "x" })
            )
            .is_err()
        );
        assert!(
            serde_json::from_value::<ClientMessage>(
                serde_json::json!({ "type": "input", "input": { "type": "exec" } })
            )
            .is_err()
        );
    }

    #[tokio::test]
    async fn watchers_and_bad_messages_are_refused() {
        let emulators = Emulators::new(None, None);
        let device = DeviceId::Avd("Pixel".into());
        let tap = r#"{"type":"input","input":{"type":"tap","x":0.5,"y":0.5}}"#;
        assert_eq!(
            handle(&emulators, &device, false, tap).await.as_deref(),
            Some("this login may watch but not control")
        );
        assert_eq!(
            handle(&emulators, &device, true, "{}").await.as_deref(),
            Some("unknown message")
        );
        assert!(
            handle(&emulators, &device, true, tap).await.is_some(),
            "a stopped AVD takes no input"
        );
    }
}
