//! Native device registration routes (`/api/push/devices`).

use {
    super::{PushAccess, require_push_access, subscription_error_status},
    antre_gateway::{
        auth::AuthIdentity,
        push::{DeviceRegistration, PresenceUpdateResult, PushDevice},
    },
    axum::{
        Extension, Json,
        extract::{Path, State},
        http::StatusCode,
        response::{IntoResponse, Response},
    },
    serde::{Deserialize, Serialize},
};

use crate::server::AppState;

#[derive(Serialize)]
pub(super) struct DeviceListResponse {
    devices: Vec<PushDevice>,
}

#[derive(Deserialize)]
pub(super) struct DevicePresenceRequest {
    client_id: String,
    #[serde(default)]
    sequence: Option<u64>,
    #[serde(default)]
    session_key: Option<String>,
    visible: bool,
}

/// Devices with their tokens: admin only, like browser subscription status.
pub(super) async fn list_devices_handler(
    identity: Option<Extension<AuthIdentity>>,
    State(state): State<AppState>,
) -> Result<Json<DeviceListResponse>, StatusCode> {
    require_push_access(identity.as_deref(), PushAccess::Admin)?;
    let push_service = state.push_service.ok_or(StatusCode::NOT_IMPLEMENTED)?;
    Ok(Json(DeviceListResponse {
        devices: push_service.list_devices().await,
    }))
}

/// Register a device or replace it (new tokens, new fallback order).
pub(super) async fn put_device_handler(
    identity: Option<Extension<AuthIdentity>>,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(registration): Json<DeviceRegistration>,
) -> Result<Response, StatusCode> {
    require_push_access(identity.as_deref(), PushAccess::Write)?;
    let push_service = state.push_service.ok_or(StatusCode::NOT_IMPLEMENTED)?;
    if registration.id != id {
        return Ok(error_response(
            StatusCode::BAD_REQUEST,
            "the device id in the path and the body differ",
        ));
    }
    match push_service.register_device(registration).await {
        Ok(device) => Ok(Json(device).into_response()),
        Err(error) => {
            let status = subscription_error_status(&error);
            if status == StatusCode::INTERNAL_SERVER_ERROR {
                tracing::error!(%error, "failed to store push device");
                return Err(status);
            }
            Ok(error_response(status, &error.to_string()))
        },
    }
}

pub(super) async fn delete_device_handler(
    identity: Option<Extension<AuthIdentity>>,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, StatusCode> {
    require_push_access(identity.as_deref(), PushAccess::Write)?;
    let push_service = state.push_service.ok_or(StatusCode::NOT_IMPLEMENTED)?;
    match push_service.remove_device(&id).await {
        Ok(true) => Ok(StatusCode::NO_CONTENT),
        Ok(false) => Err(StatusCode::NOT_FOUND),
        Err(error) => {
            tracing::error!(%error, "failed to remove push device");
            Err(StatusCode::INTERNAL_SERVER_ERROR)
        },
    }
}

pub(super) async fn device_presence_handler(
    identity: Option<Extension<AuthIdentity>>,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(request): Json<DevicePresenceRequest>,
) -> Result<StatusCode, StatusCode> {
    require_push_access(identity.as_deref(), PushAccess::Write)?;
    let push_service = state.push_service.ok_or(StatusCode::NOT_IMPLEMENTED)?;
    match push_service
        .record_device_presence(
            &id,
            &request.client_id,
            request.sequence,
            request.session_key,
            request.visible,
        )
        .await
    {
        PresenceUpdateResult::Recorded => Ok(StatusCode::NO_CONTENT),
        PresenceUpdateResult::UnknownEndpoint => Err(StatusCode::NOT_FOUND),
        PresenceUpdateResult::Revoked => Err(StatusCode::GONE),
        PresenceUpdateResult::Stale => Err(StatusCode::CONFLICT),
        PresenceUpdateResult::Invalid => Err(StatusCode::BAD_REQUEST),
        PresenceUpdateResult::TooManyClients => Err(StatusCode::TOO_MANY_REQUESTS),
    }
}

fn error_response(status: StatusCode, message: &str) -> Response {
    (status, Json(serde_json::json!({ "error": message }))).into_response()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::{
            super::tests::{identity, state_with_push, test_state},
            *,
        },
        antre_gateway::{
            auth::AuthMethod,
            push::{PushTransport, TransportKind},
        },
        antre_protocol::scopes,
        base64::Engine,
    };

    fn registration(id: &str) -> DeviceRegistration {
        #[rustfmt::skip]
        let p256dh = [
            0x04, 0x6b, 0x17, 0xd1, 0xf2, 0xe1, 0x2c, 0x42, 0x47, 0xf8, 0xbc,
            0xe6, 0xe5, 0x63, 0xa4, 0x40, 0xf2, 0x77, 0x03, 0x7d, 0x81, 0x2d,
            0xeb, 0x33, 0xa0, 0xf4, 0xa1, 0x39, 0x45, 0xd8, 0x98, 0xc2, 0x96,
            0x4f, 0xe3, 0x42, 0xe2, 0xfe, 0x1a, 0x7f, 0x9b, 0x8e, 0xe7, 0xeb,
            0x4a, 0x7c, 0x0f, 0x9e, 0x16, 0x2b, 0xce, 0x33, 0x57, 0x6b, 0x31,
            0x5e, 0xce, 0xcb, 0xb6, 0x40, 0x68, 0x37, 0xbf, 0x51, 0xf5,
        ];
        serde_json::from_value(serde_json::json!({
            "id": id,
            "platform": "ios",
            "keys": {
                "p256dh": base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(p256dh),
                "auth": base64::engine::general_purpose::URL_SAFE_NO_PAD.encode([7_u8; 16]),
            },
            "transports": [{ "kind": "apns", "token": "ab".repeat(32) }]
        }))
        .unwrap()
    }

    async fn status(response: Result<Response, StatusCode>) -> StatusCode {
        match response {
            Ok(response) => response.status(),
            Err(status) => status,
        }
    }

    #[tokio::test]
    async fn register_list_presence_and_delete() {
        let (state, _dir) = state_with_push().await;
        let put = put_device_handler(
            None,
            State(state.clone()),
            Path("iphone".into()),
            Json(registration("iphone")),
        )
        .await;
        assert_eq!(status(put).await, StatusCode::OK);

        let listed = list_devices_handler(None, State(state.clone()))
            .await
            .unwrap();
        assert_eq!(listed.0.devices.len(), 1);
        assert_eq!(
            listed.0.devices[0].registration.transports[0].kind(),
            TransportKind::Apns
        );

        let presence = |sequence| DevicePresenceRequest {
            client_id: "app".into(),
            sequence: Some(sequence),
            session_key: Some("main".into()),
            visible: true,
        };
        assert_eq!(
            device_presence_handler(
                None,
                State(state.clone()),
                Path("iphone".into()),
                Json(presence(2))
            )
            .await,
            Ok(StatusCode::NO_CONTENT)
        );
        assert_eq!(
            device_presence_handler(
                None,
                State(state.clone()),
                Path("iphone".into()),
                Json(presence(1))
            )
            .await,
            Err(StatusCode::CONFLICT)
        );

        assert_eq!(
            delete_device_handler(None, State(state.clone()), Path("iphone".into())).await,
            Ok(StatusCode::NO_CONTENT)
        );
        assert_eq!(
            delete_device_handler(None, State(state.clone()), Path("iphone".into())).await,
            Err(StatusCode::NOT_FOUND)
        );
        assert_eq!(
            device_presence_handler(None, State(state), Path("iphone".into()), Json(presence(3)))
                .await,
            Err(StatusCode::NOT_FOUND)
        );
    }

    #[tokio::test]
    async fn invalid_registrations_are_explained() {
        let (state, _dir) = state_with_push().await;
        let mismatched = put_device_handler(
            None,
            State(state.clone()),
            Path("other".into()),
            Json(registration("iphone")),
        )
        .await;
        assert_eq!(status(mismatched).await, StatusCode::BAD_REQUEST);

        let mut private = registration("iphone");
        private.transports = vec![PushTransport::WebPush {
            endpoint: "https://10.0.0.1/push".into(),
        }];
        let response = put_device_handler(
            None,
            State(state.clone()),
            Path("iphone".into()),
            Json(private),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        assert!(String::from_utf8_lossy(&body).contains("error"));
        assert!(
            list_devices_handler(None, State(state))
                .await
                .unwrap()
                .0
                .devices
                .is_empty()
        );
    }

    #[tokio::test]
    async fn scopes_and_missing_service_are_enforced() {
        let (state, _dir) = state_with_push().await;
        let read = Some(Extension(identity(AuthMethod::ApiKey, &[scopes::READ])));
        let write = Some(Extension(identity(AuthMethod::ApiKey, &[scopes::WRITE])));
        assert_eq!(
            status(
                put_device_handler(
                    read,
                    State(state.clone()),
                    Path("iphone".into()),
                    Json(registration("iphone"))
                )
                .await
            )
            .await,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            list_devices_handler(write, State(state)).await.err(),
            Some(StatusCode::FORBIDDEN),
            "tokens are only listed to admins"
        );
        assert_eq!(
            list_devices_handler(None, State(test_state(None)))
                .await
                .err(),
            Some(StatusCode::NOT_IMPLEMENTED)
        );
    }
}
