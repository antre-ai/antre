//! The device session in the iOS Keychain, one entry per daemon origin.

use security_framework::passwords;

const SERVICE: &str = "ai.antre.mobile.session";

pub fn save(account: &str, session: &str) {
    if let Err(error) = passwords::set_generic_password(SERVICE, account, session.as_bytes()) {
        tracing::warn!(%error, "could not keep the session in the Keychain");
    }
}

pub fn load(account: &str) -> Option<String> {
    let bytes = passwords::get_generic_password(SERVICE, account).ok()?;
    String::from_utf8(bytes)
        .ok()
        .filter(|session| !session.is_empty())
}

pub fn delete(account: &str) {
    let _ = passwords::delete_generic_password(SERVICE, account);
}
