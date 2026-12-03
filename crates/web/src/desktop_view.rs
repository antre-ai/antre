//! Desktop pane: `GET /api/desktop/windows` and the live view
//! `/api/desktop/ws?window=<id>`. Only windows of `tools.desktop.apps` are
//! listed or streamed; input needs `tools.desktop.allow_input` and an
//! identity that may drive a session terminal.

use std::{net::SocketAddr, sync::Arc, time::Duration};

use {
    antre_devices::{
        desktop::{Desktop, DesktopInput},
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

const RETRY_DELAY: Duration = Duration::from_secs(1);

#[derive(Debug, Deserialize)]
pub struct ViewQuery {
    window: u32,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Input { input: DesktopInput },
}

type Sink = SplitSink<WebSocket, Message>;

async fn send(sink: &mut Sink, value: serde_json::Value) -> bool {
    sink.send(Message::Text(value.to_string().into()))
        .await
        .is_ok()
}

fn desktop(state: &AppState) -> Option<Arc<Desktop>> {
    state.gateway.side_panes.desktop.get().cloned()
}

pub async fn api_desktop_windows_handler(State(state): State<AppState>) -> Response {
    let Some(desktop) = desktop(&state) else {
        return Json(serde_json::json!({ "enabled": false, "windows": [] })).into_response();
    };
    match desktop.windows().await {
        Ok(windows) => Json(serde_json::json!({
            "enabled": true,
            "input": desktop.allows_input(),
            "windows": windows,
        }))
        .into_response(),
        Err(error) => Json(serde_json::json!({
            "enabled": true,
            "input": desktop.allows_input(),
            "windows": [],
            "error": error.to_string(),
        }))
        .into_response(),
    }
}

async fn handle(desktop: &Desktop, window: u32, can_control: bool, text: &str) -> Option<String> {
    let Ok(ClientMessage::Input { input }) = serde_json::from_str::<ClientMessage>(text) else {
        return Some("unknown message".into());
    };
    if !can_control {
        return Some("this login may watch but not control".into());
    }
    desktop
        .input(window, &input)
        .await
        .err()
        .map(|error| error.to_string())
}

async fn stream(
    socket: WebSocket,
    desktop: Arc<Desktop>,
    window: u32,
    can_control: bool,
    interval: Duration,
) {
    let (mut sink, mut incoming) = socket.split();
    let ready = serde_json::json!({ "type": "ready", "canControl": can_control, "window": window });
    if !send(&mut sink, ready).await {
        return;
    }
    let mut ticker = tokio::time::interval(interval);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = ticker.tick() => {
                match desktop.screenshot(window, LIVE_MAX_EDGE).await {
                    Ok(frame) => {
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
                        if let Some(error) = handle(&desktop, window, can_control, &text).await {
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

pub async fn api_desktop_ws_handler(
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
            .desktop
            .frame_interval_ms
            .max(50),
    );
    let desktop = desktop(&state);
    ws.on_upgrade(move |mut socket| async move {
        let Some(desktop) = desktop else {
            let _ = socket
                .send(Message::Text(
                    serde_json::json!({ "type": "unavailable" })
                        .to_string()
                        .into(),
                ))
                .await;
            return;
        };
        let can_control = access == Access::Write && desktop.allows_input();
        stream(socket, desktop, query.window, can_control, interval).await;
    })
    .into_response()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        antre_devices::{
            DeviceError,
            desktop::{Backend, Event, WindowSnapshot},
        },
    };

    struct NoWindows;

    impl Backend for NoWindows {
        fn windows(&self) -> Result<Vec<WindowSnapshot>, DeviceError> {
            Ok(Vec::new())
        }

        fn capture(&self, _id: u32) -> Result<image::DynamicImage, DeviceError> {
            Err(DeviceError::UnknownDevice("none".into()))
        }

        fn send(&self, _events: &[Event]) -> Result<(), DeviceError> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn watchers_unknown_windows_and_bad_messages_are_refused() {
        let config = antre_config::schema::DesktopConfig {
            enabled: true,
            apps: vec!["*".into()],
            allow_input: true,
            ..Default::default()
        };
        let desktop = Desktop::new(Arc::new(NoWindows), config);
        let click = r#"{"type":"input","input":{"type":"click","x":0.5,"y":0.5}}"#;
        assert_eq!(
            handle(&desktop, 1, false, click).await.as_deref(),
            Some("this login may watch but not control")
        );
        assert_eq!(
            handle(&desktop, 1, true, r#"{"type":"exec"}"#)
                .await
                .as_deref(),
            Some("unknown message")
        );
        assert!(
            handle(&desktop, 1, true, click)
                .await
                .unwrap()
                .contains("unknown device")
        );
    }
}
