//! Which daemon addresses the shell accepts.

use url::Url;

/// Why an address is refused. The app's own page translates the `code`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AddressError {
    #[error("enter your Antre server's address")]
    Empty,
    #[error("this is not a valid https address")]
    Invalid,
    #[error("refusing plain http to a non-loopback host; use https")]
    Insecure,
    #[error("the address must not contain a user name or password")]
    Credentials,
}

/// Only `https`, or `http` to a loopback address: a remote daemon's session
/// cookie and API key must not cross the network in clear text.
pub fn parse(input: &str) -> Result<Url, AddressError> {
    let url = Url::parse(input.trim()).map_err(|_| AddressError::Invalid)?;
    match url.scheme() {
        "https" => Ok(url),
        "http" if is_loopback(&url) => Ok(url),
        "http" => Err(AddressError::Insecure),
        _ => Err(AddressError::Invalid),
    }
}

fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(domain)) => domain.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clear_text_is_only_accepted_on_loopback() {
        assert!(parse("https://box.example").is_ok());
        assert!(parse("http://box.example").is_err());
        assert!(parse("ftp://box.example").is_err());
        assert!(parse("http://127.0.0.1:1234").is_ok());
        assert!(parse("http://[::1]:1234").is_ok());
        assert!(parse("http://LOCALHOST:1234").is_ok());
        assert!(parse("not a url").is_err());
    }
}
