//! `GET /api/workspace/raw?session=<key>&path=<path>[&download=true]`: bytes
//! of a workspace file for the Files pane previews and the model viewer, or
//! of any workspace file as a download.

use {
    antre_gateway::side_panes::raw::{self, RawError, RawUse},
    antre_httpd::AppState,
    axum::{
        extract::{Query, State},
        http::{StatusCode, header},
        response::{IntoResponse, Response},
    },
    serde::Deserialize,
};

#[derive(Debug, Deserialize)]
pub struct RawQuery {
    session: String,
    path: String,
    #[serde(default)]
    download: bool,
}

fn status(error: &RawError) -> StatusCode {
    match error {
        RawError::NoWorkspace | RawError::Files(_) => StatusCode::NOT_FOUND,
        RawError::Unsupported => StatusCode::UNSUPPORTED_MEDIA_TYPE,
        RawError::Outside => StatusCode::FORBIDDEN,
        RawError::TooLarge(_) => StatusCode::PAYLOAD_TOO_LARGE,
    }
}

/// Headers that keep the bytes from ever being rendered as a document on
/// the app origin.
fn response(file: raw::RawFile) -> Response {
    (
        [
            (header::CONTENT_TYPE, file.content_type),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "sandbox; default-src 'none'",
            ),
            (header::CONTENT_DISPOSITION, "attachment"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        file.bytes,
    )
        .into_response()
}

pub async fn api_workspace_raw_handler(
    Query(query): Query<RawQuery>,
    State(state): State<AppState>,
) -> Response {
    let purpose = if query.download {
        RawUse::Download
    } else {
        RawUse::Preview
    };
    match raw::read_session_file(&state.gateway, &query.session, &query.path, purpose).await {
        Ok(file) => response(file),
        Err(error) => (status(&error), error.to_string()).into_response(),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn errors_map_to_statuses() {
        assert_eq!(
            status(&RawError::Unsupported),
            StatusCode::UNSUPPORTED_MEDIA_TYPE
        );
        assert_eq!(status(&RawError::Outside), StatusCode::FORBIDDEN);
        assert_eq!(
            status(&RawError::TooLarge(1)),
            StatusCode::PAYLOAD_TOO_LARGE
        );
        assert_eq!(status(&RawError::NoWorkspace), StatusCode::NOT_FOUND);
    }

    #[test]
    fn responses_cannot_render_as_pages() {
        let response = response(raw::RawFile {
            bytes: b"glTF".to_vec(),
            content_type: "model/gltf-binary",
        });
        let headers = response.headers();
        assert_eq!(headers[header::CONTENT_TYPE], "model/gltf-binary");
        assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert!(
            headers[header::CONTENT_SECURITY_POLICY]
                .to_str()
                .unwrap()
                .starts_with("sandbox")
        );
        assert_eq!(headers[header::CONTENT_DISPOSITION], "attachment");
    }
}
