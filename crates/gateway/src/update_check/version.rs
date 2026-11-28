//! Release version parsing and ordering.

pub(super) fn normalize_version(value: &str) -> String {
    value.trim().trim_start_matches(['v', 'V']).to_owned()
}

pub(super) fn is_pre_release(version: &str) -> bool {
    normalize_version(version).contains('-')
}

/// Whether `version` follows one of the schemes [`is_newer_version`] orders.
pub(super) fn is_known_version(version: &str) -> bool {
    let normalized = normalize_version(version);
    parse_date_version(&normalized).is_some() || parse_semver_triplet(&normalized).is_some()
}

/// Compare two version strings. Handles three cases:
/// 1. Both date-based (`YYYYMMDD.NN`) — compare as `(date, seq)` tuples.
/// 2. Both semver (`x.y.z`) — compare as `(major, minor, patch)` tuples.
/// 3. Mixed: any date-based version is considered newer than any semver version,
///    ensuring users on old semver builds see the update to the new scheme.
pub(super) fn is_newer_version(latest: &str, current: &str) -> bool {
    let latest_n = normalize_version(latest);
    let current_n = normalize_version(current);

    match (
        parse_date_version(&latest_n),
        parse_date_version(&current_n),
    ) {
        (Some(l), Some(c)) => l > c,
        (Some(_), None) => true,
        (None, Some(_)) => false,
        (None, None) => {
            matches!(
                (parse_semver_triplet(&latest_n), parse_semver_triplet(&current_n)),
                (Some(l), Some(c)) if l > c
            )
        },
    }
}

/// Parse a date-based version `YYYYMMDD.NN` into `(date, sequence)`.
pub(super) fn parse_date_version(version: &str) -> Option<(u32, u32)> {
    let (date_str, seq_str) = version.split_once('.')?;
    if date_str.len() != 8 || !date_str.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if seq_str.contains('.') || !seq_str.chars().all(|c| c.is_ascii_digit()) || seq_str.is_empty() {
        return None;
    }
    let date: u32 = date_str.parse().ok()?;
    let seq: u32 = seq_str.parse().ok()?;
    Some((date, seq))
}

pub(super) fn parse_semver_triplet(version: &str) -> Option<(u64, u64, u64)> {
    let normalized = normalize_version(version);
    let core = normalized
        .split_once(['-', '+'])
        .map(|(v, _)| v)
        .unwrap_or(&normalized);
    let mut parts = core.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_date_versions() {
        assert_eq!(parse_date_version("20260311.01"), Some((20260311, 1)));
        assert_eq!(parse_date_version("20260311.1"), Some((20260311, 1)));
        assert_eq!(parse_date_version("20260101.99"), Some((20260101, 99)));
    }

    #[test]
    fn rejects_invalid_date_versions() {
        assert_eq!(parse_date_version("0.10.18"), None);
        assert_eq!(parse_date_version("v0.10.18"), None);
        assert_eq!(parse_date_version("latest"), None);
        assert_eq!(parse_date_version("2026031.01"), None);
        assert_eq!(parse_date_version("202603110.01"), None);
    }

    #[test]
    fn semver_not_confused_with_date() {
        assert_eq!(parse_date_version("1.2.3"), None);
        assert_eq!(parse_date_version("0.10.18"), None);
    }

    #[test]
    fn parses_valid_semver() {
        assert_eq!(parse_semver_triplet("0.10.18"), Some((0, 10, 18)));
        assert_eq!(parse_semver_triplet("v1.2.3"), Some((1, 2, 3)));
        assert_eq!(parse_semver_triplet("0.11.0-rc.1"), Some((0, 11, 0)));
    }

    #[test]
    fn rejects_date_version_as_semver() {
        assert_eq!(parse_semver_triplet("20260311.01"), None);
    }

    #[test]
    fn compares_semver_versions() {
        assert!(is_newer_version("0.3.0", "0.2.9"));
        assert!(is_newer_version("v1.0.0", "0.9.9"));
        assert!(!is_newer_version("0.2.5", "0.2.5"));
        assert!(!is_newer_version("0.2.4", "0.2.5"));
        assert!(!is_newer_version("latest", "0.2.5"));
    }

    #[test]
    fn compares_date_versions() {
        assert!(is_newer_version("20260312.01", "20260311.01"));
        assert!(is_newer_version("20260311.02", "20260311.01"));
        assert!(is_newer_version("20260311.10", "20260311.9"));
        assert!(!is_newer_version("20260311.01", "20260311.01"));
        assert!(!is_newer_version("20260310.01", "20260311.01"));
    }

    #[test]
    fn date_version_newer_than_any_semver() {
        assert!(is_newer_version("20260311.01", "0.10.18"));
        assert!(is_newer_version("20260311.01", "99.99.99"));
    }

    #[test]
    fn semver_not_newer_than_date_version() {
        assert!(!is_newer_version("0.10.18", "20260311.01"));
        assert!(!is_newer_version("99.99.99", "20260311.01"));
    }

    #[test]
    fn strips_pre_release_metadata_before_compare() {
        assert!(is_newer_version("v0.3.0-rc.1", "0.2.9"));
        assert!(!is_newer_version("v0.2.5+build.42", "0.2.5"));
    }

    #[test]
    fn detects_pre_release_versions() {
        assert!(is_pre_release("0.11.0-rc.1"));
        assert!(is_pre_release("v0.11.0-beta.2"));
        assert!(!is_pre_release("0.10.7"));
        assert!(!is_pre_release("v0.10.7"));
        assert!(!is_pre_release("20260311.01"));
    }

    #[test]
    fn recognizes_known_version_schemes() {
        assert!(is_known_version("20261201.01"));
        assert!(is_known_version("v0.10.18"));
        assert!(!is_known_version("nightly"));
        assert!(!is_known_version("20261201"));
    }
}
