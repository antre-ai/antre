//! Structural checks shared by device registrations and relay requests.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};

pub(crate) const MAX_ENDPOINT_LEN: usize = 2_048;
pub(crate) const MAX_APNS_TOKEN_LEN: usize = 200;
pub(crate) const MIN_APNS_TOKEN_LEN: usize = 64;
pub(crate) const MAX_FCM_TOKEN_LEN: usize = 1_024;

/// Why an endpoint URL was refused.
pub(crate) fn https_endpoint_error(endpoint: &str) -> Option<&'static str> {
    if endpoint.is_empty() {
        return Some("endpoint must not be empty");
    }
    if endpoint.len() > MAX_ENDPOINT_LEN {
        return Some("endpoint is too long");
    }
    let Ok(parsed) = url::Url::parse(endpoint) else {
        return Some("endpoint is not an absolute URL");
    };
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Some("endpoint must be an absolute HTTPS URL");
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Some("endpoint must not contain credentials");
    }
    if parsed.fragment().is_some() {
        return Some("endpoint must not contain a fragment");
    }
    None
}

pub(crate) fn apns_token_error(token: &str) -> Option<&'static str> {
    let valid = (MIN_APNS_TOKEN_LEN..=MAX_APNS_TOKEN_LEN).contains(&token.len())
        && token.len().is_multiple_of(2)
        && token.bytes().all(|byte| byte.is_ascii_hexdigit());
    (!valid).then_some("APNS token must be 64 to 200 hexadecimal characters")
}

pub(crate) fn fcm_token_error(token: &str) -> Option<&'static str> {
    let valid = (1..=MAX_FCM_TOKEN_LEN).contains(&token.len())
        && token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b':'));
    (!valid).then_some("FCM token must be 1 to 1024 characters of [A-Za-z0-9_:-]")
}

/// Identifier made of `[A-Za-z0-9_-]`, used for device ids and collapse ids.
pub(crate) fn is_identifier(value: &str, max_len: usize) -> bool {
    (1..=max_len).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

pub(crate) fn decode_b64url(value: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(value).ok()
}
