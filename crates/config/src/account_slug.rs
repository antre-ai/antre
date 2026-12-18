//! The short names accounts go by in files, commands and the database.

const MAX_LEN: usize = 64;
/// Starts the opaque ids of the database, so an id is never read as a slug.
pub const ACCOUNT_ID_PREFIX: &str = "acc_";

/// Whether `value` can name an account as it is.
#[must_use]
pub fn is_account_slug(value: &str) -> bool {
    value.len() <= MAX_LEN
        && value
            .bytes()
            .next()
            .is_some_and(|first| first.is_ascii_lowercase() || first.is_ascii_digit())
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
        && !matches!(value, "auto" | "automatic")
        && !value.starts_with(ACCOUNT_ID_PREFIX)
}

/// The slug for a name a person typed: lower case, with `-` for anything a
/// slug cannot hold.
#[must_use]
pub fn account_slug(value: &str) -> String {
    let mut slug = String::new();
    for ch in value.trim().chars().flat_map(char::to_lowercase) {
        if ch.is_ascii_alphanumeric() || (ch == '_' && !slug.is_empty()) {
            slug.push(ch);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    slug.truncate(MAX_LEN);
    let slug = slug.trim_end_matches('-');
    if is_account_slug(slug) {
        slug.to_string()
    } else {
        format!("account-{slug}")
            .trim_end_matches('-')
            .chars()
            .take(MAX_LEN)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_slug_made_from_a_name_is_valid() {
        for (name, slug) in [
            ("Work", "work"),
            ("Équipe Healabs!", "quipe-healabs"),
            ("my_key", "my_key"),
            ("", "account"),
            ("Auto", "account-auto"),
            ("acc_1", "account-acc_1"),
            ("--x--", "x"),
        ] {
            assert_eq!(account_slug(name), slug, "{name}");
            assert!(is_account_slug(&account_slug(name)), "{name}");
        }
        assert!(is_account_slug(&account_slug(&"é a".repeat(80))));
        assert!(!is_account_slug("Work"));
        assert!(!is_account_slug(""));
    }
}
