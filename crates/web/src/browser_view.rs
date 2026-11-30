//! Live view of the agent's browser for the Browser pane:
//! `/api/browser/view/ws?session=<key>`. Frames come from the CDP
//! screencast of the page the agent's `browser` tool uses for that chat
//! session. An identity that may drive the session (the same rule as typing
//! in its terminal) can take control: the agent's browser actions then wait,
//! and input is accepted, until it hands control back or the socket closes.

use std::{net::SocketAddr, time::Duration};

use {
    antre_browser::screencast::{self, ViewInput, ViewNavigation},
    antre_httpd::AppState,
    axum::{
        extract::{
            ConnectInfo, Query, State, WebSocketUpgrade,
            ws::{Message, WebSocket},
        },
        http::StatusCode,
        response::{IntoResponse, Response},
    },
    futures::{SinkExt, StreamExt, stream::SplitSink},
    serde::Deserialize,
};

use crate::terminal::{
    auth::{is_local_connection, is_same_origin},
    view_access::{Access, access},
};

const IDLE_POLL: Duration = Duration::from_secs(1);
const LOCATION_POLL: Duration = Duration::from_millis(750);
const DEFAULT_MAX_SIZE: i64 = 1280;
const MAX_FRAME_SIZE: i64 = 2560;

#[derive(Debug, Deserialize)]
pub struct ViewQuery {
    session: String,
    #[serde(default)]
    max_width: Option<i64>,
    #[serde(default)]
    max_height: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Input { input: ViewInput },
    Navigate { navigation: ViewNavigation },
    TakeControl,
    ReleaseControl,
}

/// This socket's hold on the session's browser.
struct Control {
    browsers: antre_tools::browser::AgentBrowsers,
    session: String,
    can_control: bool,
    guard: Option<antre_tools::browser_takeover::TakeoverGuard>,
}

impl Control {
    /// Apply a take or release request; `None` for any other message.
    fn apply(&mut self, message: &ClientMessage) -> Option<serde_json::Value> {
        match message {
            ClientMessage::TakeControl => {
                if self.can_control && self.guard.is_none() {
                    self.guard = Some(self.browsers.take_control(&self.session));
                }
            },
            ClientMessage::ReleaseControl => self.guard = None,
            _ => return None,
        }
        Some(serde_json::json!({ "type": "control", "held": self.guard.is_some() }))
    }

    fn held(&self) -> bool {
        self.guard.is_some()
    }
}

type Sink = SplitSink<WebSocket, Message>;

async fn send(sink: &mut Sink, value: serde_json::Value) -> bool {
    sink.send(Message::Text(value.to_string().into()))
        .await
        .is_ok()
}

/// Read client messages until the page goes away or the socket closes.
/// Returns `false` once the socket is gone.
async fn stream_page(
    page: antre_browser::Page,
    sink: &mut Sink,
    stream: &mut futures::stream::SplitStream<WebSocket>,
    control: &mut Control,
    size: (i64, i64),
) -> bool {
    let mut frames = match screencast::start(&page, size.0, size.1).await {
        Ok(frames) => Box::pin(frames),
        Err(error) => {
            return send(
                sink,
                serde_json::json!({ "type": "error", "message": error.to_string() }),
            )
            .await;
        },
    };
    let mut location = screencast::Location::default();
    let mut ticker = tokio::time::interval(LOCATION_POLL);
    let open = loop {
        tokio::select! {
            frame = frames.next() => {
                let Some(frame) = frame else { break true };
                let mut payload = serde_json::to_value(&frame).unwrap_or_default();
                payload["type"] = "frame".into();
                if !send(sink, payload).await {
                    break false;
                }
            },
            _ = ticker.tick() => {
                match screencast::location(&page).await {
                    Ok(current) if current != location => {
                        location = current;
                        let mut payload = serde_json::to_value(&location).unwrap_or_default();
                        payload["type"] = "location".into();
                        if !send(sink, payload).await {
                            break false;
                        }
                    },
                    Ok(_) => {},
                    Err(_) => break true,
                }
            },
            message = stream.next() => {
                let Some(Ok(message)) = message else { break false };
                let Message::Text(text) = message else {
                    if matches!(message, Message::Close(_)) { break false; }
                    continue;
                };
                let Ok(message) = serde_json::from_str::<ClientMessage>(&text) else { continue };
                if let Some(reply) = control.apply(&message) {
                    if !send(sink, reply).await { break false; }
                    continue;
                }
                if !control.held() {
                    continue;
                }
                let result = match message {
                    ClientMessage::Input { input } => screencast::dispatch(&page, input).await,
                    ClientMessage::Navigate { navigation } => screencast::navigate(&page, navigation).await,
                    ClientMessage::TakeControl | ClientMessage::ReleaseControl => continue,
                };
                if let Err(error) = result
                    && !send(sink, serde_json::json!({ "type": "error", "message": error.to_string() })).await
                {
                    break false;
                }
            },
        }
    };
    screencast::stop(&page).await;
    open
}

pub async fn api_browser_view_ws_handler(
    ws: WebSocketUpgrade,
    Query(query): Query<ViewQuery>,
    headers: axum::http::HeaderMap,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    State(state): State<AppState>,
) -> Response {
    if let Some(origin) = headers
        .get(axum::http::header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    {
        let host = headers
            .get(axum::http::header::HOST)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("");
        if !is_same_origin(origin, host) {
            return (
                StatusCode::FORBIDDEN,
                "cross-origin WebSocket connections are not allowed",
            )
                .into_response();
        }
    }
    let is_local = is_local_connection(
        &headers,
        addr,
        state.gateway.behind_proxy,
        state.gateway.trust_docker_loopback,
    );
    let Some(store) = state.gateway.credential_store.as_ref() else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let identity = match antre_httpd::auth_middleware::check_auth(store, &headers, is_local).await {
        antre_httpd::auth_middleware::AuthResult::Allowed(identity) => identity,
        _ => return StatusCode::UNAUTHORIZED.into_response(),
    };
    let access = access(Some(&identity));
    if access == Access::None {
        return StatusCode::FORBIDDEN.into_response();
    }
    let browsers = state.gateway.side_panes.browsers.get().cloned();
    let size = (
        query
            .max_width
            .unwrap_or(DEFAULT_MAX_SIZE)
            .clamp(160, MAX_FRAME_SIZE),
        query
            .max_height
            .unwrap_or(DEFAULT_MAX_SIZE)
            .clamp(120, MAX_FRAME_SIZE),
    );
    let session = query.session;
    ws.on_upgrade(move |socket| async move {
        let (mut sink, mut stream) = socket.split();
        let can_control = access == Access::Write;
        let Some(browsers) = browsers else {
            let _ = send(&mut sink, serde_json::json!({ "type": "unavailable" })).await;
            return;
        };
        if !send(
            &mut sink,
            serde_json::json!({ "type": "ready", "canControl": can_control }),
        )
        .await
        {
            return;
        }
        // Dropping `control` when the socket closes hands the browser back.
        let mut control = Control {
            browsers: browsers.clone(),
            session: session.clone(),
            can_control,
            guard: None,
        };
        loop {
            if let Some(page) = browsers.page(&session).await {
                if !stream_page(page, &mut sink, &mut stream, &mut control, size).await {
                    return;
                }
                continue;
            }
            if !send(&mut sink, serde_json::json!({ "type": "idle" })).await {
                return;
            }
            tokio::select! {
                _ = tokio::time::sleep(IDLE_POLL) => {},
                message = stream.next() => {
                    match message {
                        Some(Ok(Message::Text(text))) => {
                            let reply = serde_json::from_str::<ClientMessage>(&text)
                                .ok()
                                .and_then(|message| control.apply(&message));
                            if let Some(reply) = reply && !send(&mut sink, reply).await {
                                return;
                            }
                        },
                        Some(Ok(Message::Ping(_) | Message::Pong(_))) => {},
                        _ => return,
                    }
                },
            }
        }
    })
    .into_response()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn client_messages_parse() {
        let input: ClientMessage = serde_json::from_value(serde_json::json!({
            "type": "input",
            "input": { "type": "text", "text": "hello" }
        }))
        .unwrap();
        assert!(matches!(input, ClientMessage::Input {
            input: ViewInput::Text { .. }
        }));
        let navigate: ClientMessage = serde_json::from_value(serde_json::json!({
            "type": "navigate",
            "navigation": { "action": "back" }
        }))
        .unwrap();
        assert!(matches!(navigate, ClientMessage::Navigate {
            navigation: ViewNavigation::Back
        }));
        assert!(
            serde_json::from_value::<ClientMessage>(serde_json::json!({ "type": "evaluate" }))
                .is_err()
        );
        assert!(matches!(
            serde_json::from_value::<ClientMessage>(serde_json::json!({ "type": "take_control" })),
            Ok(ClientMessage::TakeControl)
        ));
    }

    fn control(can_control: bool) -> Control {
        let config = antre_config::schema::BrowserConfig {
            enabled: true,
            ..Default::default()
        };
        let tool = antre_tools::browser::BrowserTool::from_config(&config).unwrap();
        Control {
            browsers: tool.agent_browsers(),
            session: "s".into(),
            can_control,
            guard: None,
        }
    }

    #[test]
    fn taking_control_pauses_the_agent_until_released_or_closed() {
        let mut control = control(true);
        let browsers = control.browsers.clone();

        let reply = control.apply(&ClientMessage::TakeControl).unwrap();
        assert_eq!(reply["held"], true);
        assert!(browsers.is_controlled("s"));
        assert!(!browsers.is_controlled("other"));

        let reply = control.apply(&ClientMessage::ReleaseControl).unwrap();
        assert_eq!(reply["held"], false);
        assert!(!browsers.is_controlled("s"));

        control.apply(&ClientMessage::TakeControl);
        assert!(browsers.is_controlled("s"));
        drop(control);
        assert!(
            !browsers.is_controlled("s"),
            "closing the socket hands control back"
        );
    }

    #[test]
    fn watchers_cannot_take_control() {
        let mut control = control(false);
        let reply = control.apply(&ClientMessage::TakeControl).unwrap();
        assert_eq!(reply["held"], false);
        assert!(
            control
                .apply(&ClientMessage::Navigate {
                    navigation: ViewNavigation::Back
                })
                .is_none()
        );
    }
}
