//! HTTP and WebSocket endpoints of the session terminals:
//! `/api/terminal/session/tabs` and `/api/terminal/session/ws`.

use std::{net::SocketAddr, sync::Arc};

use {
    antre_gateway::{auth::AuthIdentity, side_panes::workspace, state::GatewayState},
    antre_httpd::AppState,
    axum::{
        Extension, Json,
        extract::{
            ConnectInfo, Query, State, WebSocketUpgrade,
            ws::{Message, WebSocket},
        },
        http::StatusCode,
        response::{IntoResponse, Response},
    },
    base64::Engine as _,
    futures::{SinkExt, StreamExt},
    serde::Deserialize,
    tokio::sync::broadcast::error::RecvError,
};

use super::{
    auth::{is_local_connection, is_same_origin},
    session::{SESSION_TERMINALS, TabEvent},
    types::{HOST_TERMINAL_MAX_INPUT_BYTES, TERMINAL_DISABLED, terminal_error},
    view_access::{Access, access},
};

#[derive(Debug, Deserialize)]
pub struct SessionQuery {
    session: String,
    #[serde(default)]
    tab: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Input { data: String },
    Resize { cols: u16, rows: u16 },
    Ping,
}

fn error(status: StatusCode, code: &str, message: impl Into<String>) -> Response {
    (status, Json(terminal_error(code, message))).into_response()
}

/// Terminals are for web sessions; channel conversations have no shell.
async fn check_session(state: &GatewayState, session: &str) -> Result<(), Box<Response>> {
    if !state.config().server.is_terminal_enabled() {
        return Err(Box::new(error(
            StatusCode::FORBIDDEN,
            TERMINAL_DISABLED,
            "terminal has been disabled by the server administrator",
        )));
    }
    let entry = match state.services.session_metadata.as_ref() {
        Some(metadata) => metadata.get(session).await,
        None => None,
    };
    match entry {
        Some(entry) if entry.channel_binding.is_some() => Err(Box::new(error(
            StatusCode::FORBIDDEN,
            "TERMINAL_CHANNEL_SESSION",
            "channel sessions have no terminal",
        ))),
        Some(_) => Ok(()),
        None => Err(Box::new(error(
            StatusCode::NOT_FOUND,
            "TERMINAL_SESSION_NOT_FOUND",
            "unknown session",
        ))),
    }
}

pub async fn api_session_tabs_handler(
    State(state): State<AppState>,
    identity: Option<Extension<AuthIdentity>>,
    Query(query): Query<SessionQuery>,
) -> Response {
    if access(identity.as_deref()) == Access::None {
        return error(
            StatusCode::FORBIDDEN,
            "TERMINAL_FORBIDDEN",
            "insufficient scope",
        );
    }
    if let Err(response) = check_session(&state.gateway, &query.session).await {
        return *response;
    }
    let target = match workspace::resolve_root(&state.gateway, &query.session).await {
        workspace::WorkspaceRoot::None => None,
        root => root.path().map(|path| path.display().to_string()),
    };
    Json(serde_json::json!({
        "tabs": SESSION_TERMINALS.list(&query.session),
        "cwd": target,
        "canWrite": access(identity.as_deref()) == Access::Write,
    }))
    .into_response()
}

pub async fn api_session_tabs_create_handler(
    State(state): State<AppState>,
    identity: Option<Extension<AuthIdentity>>,
    Query(query): Query<SessionQuery>,
) -> Response {
    if access(identity.as_deref()) != Access::Write {
        return error(
            StatusCode::FORBIDDEN,
            "TERMINAL_FORBIDDEN",
            "insufficient scope",
        );
    }
    if let Err(response) = check_session(&state.gateway, &query.session).await {
        return *response;
    }
    let target = workspace::resolve_terminal(&state.gateway, &query.session).await;
    let logs = Arc::clone(&state.gateway.side_panes.terminal_logs);
    let session = query.session.clone();
    match tokio::task::spawn_blocking(move || SESSION_TERMINALS.open(&session, &target, &logs))
        .await
    {
        Ok(Ok(tab)) => Json(serde_json::json!({ "tab": tab })).into_response(),
        Ok(Err(message)) => error(StatusCode::CONFLICT, "TERMINAL_OPEN_FAILED", message),
        Err(join) => error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "TERMINAL_OPEN_FAILED",
            join.to_string(),
        ),
    }
}

pub async fn api_session_tabs_delete_handler(
    State(state): State<AppState>,
    identity: Option<Extension<AuthIdentity>>,
    Query(query): Query<SessionQuery>,
) -> Response {
    if access(identity.as_deref()) != Access::Write {
        return error(
            StatusCode::FORBIDDEN,
            "TERMINAL_FORBIDDEN",
            "insufficient scope",
        );
    }
    let Some(tab) = query.tab.as_deref() else {
        return error(
            StatusCode::BAD_REQUEST,
            "TERMINAL_TAB_MISSING",
            "missing tab",
        );
    };
    let closed =
        SESSION_TERMINALS.close(&query.session, tab, &state.gateway.side_panes.terminal_logs);
    Json(serde_json::json!({ "closed": closed })).into_response()
}

async fn send_json(
    sink: &mut futures::stream::SplitSink<WebSocket, Message>,
    value: serde_json::Value,
) -> bool {
    sink.send(Message::Text(value.to_string().into()))
        .await
        .is_ok()
}

async fn send_output(
    sink: &mut futures::stream::SplitSink<WebSocket, Message>,
    bytes: &[u8],
) -> bool {
    send_json(
        sink,
        serde_json::json!({
            "type": "output",
            "encoding": "base64",
            "data": base64::engine::general_purpose::STANDARD.encode(bytes),
        }),
    )
    .await
}

pub async fn api_session_ws_handler(
    ws: WebSocketUpgrade,
    Query(query): Query<SessionQuery>,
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
    let identity = match state.gateway.credential_store.as_ref() {
        Some(store) => {
            match antre_httpd::auth_middleware::check_auth(store, &headers, is_local).await {
                antre_httpd::auth_middleware::AuthResult::Allowed(identity) => identity,
                _ => {
                    return error(
                        StatusCode::UNAUTHORIZED,
                        "AUTH_NOT_AUTHENTICATED",
                        "not authenticated",
                    );
                },
            }
        },
        None => {
            return error(
                StatusCode::UNAUTHORIZED,
                "AUTH_NOT_AUTHENTICATED",
                "not authenticated",
            );
        },
    };
    let access = access(Some(&identity));
    if access == Access::None {
        return error(
            StatusCode::FORBIDDEN,
            "TERMINAL_FORBIDDEN",
            "insufficient scope",
        );
    }
    if let Err(response) = check_session(&state.gateway, &query.session).await {
        return *response;
    }
    let Some(tab) = query
        .tab
        .as_deref()
        .and_then(|tab| SESSION_TERMINALS.get(&query.session, tab))
    else {
        return error(
            StatusCode::NOT_FOUND,
            "TERMINAL_TAB_NOT_FOUND",
            "no such terminal",
        );
    };
    let backlog = state
        .gateway
        .side_panes
        .terminal_logs
        .raw(&query.session, &tab.info.id);
    ws.on_upgrade(move |socket| async move {
        let (mut sink, mut stream) = socket.split();
        let mut events = tab.subscribe();
        if !send_json(
            &mut sink,
            serde_json::json!({ "type": "ready", "tab": tab.info.id, "canWrite": access == Access::Write }),
        )
        .await
            || (!backlog.is_empty() && !send_output(&mut sink, &backlog).await)
        {
            return;
        }
        loop {
            tokio::select! {
                event = events.recv() => match event {
                    Ok(TabEvent::Output(bytes)) => {
                        if !send_output(&mut sink, &bytes).await {
                            break;
                        }
                    },
                    Ok(TabEvent::Exited) | Err(RecvError::Closed) => {
                        let _ = send_json(&mut sink, serde_json::json!({ "type": "exited" })).await;
                        break;
                    },
                    Err(RecvError::Lagged(_)) => {},
                },
                message = stream.next() => {
                    let Some(Ok(message)) = message else { break };
                    let Message::Text(text) = message else {
                        if matches!(message, Message::Close(_)) { break; }
                        continue;
                    };
                    match serde_json::from_str::<ClientMessage>(&text) {
                        Ok(ClientMessage::Input { data }) => {
                            if access != Access::Write || data.len() > HOST_TERMINAL_MAX_INPUT_BYTES {
                                continue;
                            }
                            if tab.write(&data).is_err() {
                                break;
                            }
                        },
                        Ok(ClientMessage::Resize { cols, rows }) => {
                            if access == Access::Write {
                                tab.resize(cols, rows);
                            }
                        },
                        Ok(ClientMessage::Ping) => {
                            if !send_json(&mut sink, serde_json::json!({ "type": "pong" })).await {
                                break;
                            }
                        },
                        Err(_) => {},
                    }
                },
            }
        }
    })
    .into_response()
}
