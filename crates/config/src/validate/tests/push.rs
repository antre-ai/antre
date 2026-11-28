use super::*;

fn relay_url_errors(url: &str) -> usize {
    validate_toml_str(&format!("[push.relay]\nurl = \"{url}\"\n"))
        .diagnostics
        .iter()
        .filter(|d| d.severity == Severity::Error && d.path == "push.relay.url")
        .count()
}

#[test]
fn push_relay_section_is_known() {
    let result = validate_toml_str(
        "[push.relay]\nurl = \"https://push.example.org\"\nregistration_key = \"invite\"\n",
    );
    assert!(
        !result
            .diagnostics
            .iter()
            .any(|d| d.path.starts_with("push")),
        "unexpected push diagnostics: {:?}",
        result.diagnostics
    );
    assert!(AntreConfig::default().push.relay.url.is_none());
}

#[test]
fn push_relay_url_must_use_tls_off_loopback() {
    assert_eq!(relay_url_errors("https://push.example.org"), 0);
    assert_eq!(relay_url_errors("http://127.0.0.1:8090"), 0);
    assert_eq!(relay_url_errors("http://localhost:8090"), 0);
    assert_eq!(relay_url_errors("http://push.example.org"), 1);
    assert_eq!(relay_url_errors("ftp://push.example.org"), 1);
    assert_eq!(relay_url_errors("push.example.org"), 1);
}

#[test]
fn push_unknown_key_is_flagged() {
    let result = validate_toml_str("[push.relay]\nendpoint = \"https://x\"\n");
    assert!(
        result
            .diagnostics
            .iter()
            .any(|d| d.path == "push.relay.endpoint")
    );
}
