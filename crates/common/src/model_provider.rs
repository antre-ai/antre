//! Which provider a model id names.

/// The provider of a `provider::model` id, or `None` for a bare model id.
#[must_use]
pub fn provider_of(model_id: &str) -> Option<&str> {
    model_id
        .split_once("::")
        .map(|(provider, _)| provider)
        .filter(|provider| !provider.is_empty())
}

/// Whether going from one model to the other leaves its provider, so an
/// account chosen for the first means nothing for the second. Bare ids say
/// nothing: the account resolver ignores a mismatch.
#[must_use]
pub fn leaves_provider(from: Option<&str>, to: Option<&str>) -> bool {
    match (from.and_then(provider_of), to.and_then(provider_of)) {
        (Some(from), Some(to)) => from != to,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_two_named_providers_can_differ() {
        assert_eq!(provider_of("zai::glm-5.3"), Some("zai"));
        assert_eq!(provider_of("glm-5.3"), None);
        assert_eq!(provider_of("::glm-5.3"), None);
        assert!(leaves_provider(Some("zai::glm-5.3"), Some("openai::gpt-5")));
        assert!(!leaves_provider(Some("zai::glm-5.3"), Some("zai::glm-5")));
        assert!(!leaves_provider(Some("glm-5.3"), Some("openai::gpt-5")));
        assert!(!leaves_provider(None, Some("openai::gpt-5")));
        assert!(!leaves_provider(Some("zai::glm-5.3"), None));
    }
}
