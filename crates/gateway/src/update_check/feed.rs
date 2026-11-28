//! Release feeds the update checker understands.

use super::version::{is_known_version, is_newer_version, is_pre_release, normalize_version};

/// One entry of the GitHub Releases API list
/// (`GET /repos/{owner}/{repo}/releases`).
#[derive(Debug, Clone, serde::Deserialize)]
pub(super) struct GithubRelease {
    pub tag_name: String,
    pub html_url: Option<String>,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
}

/// A channel entry in a `releases.json` manifest.
#[derive(Debug, Clone, serde::Deserialize)]
pub(super) struct ReleaseChannel {
    pub version: String,
    pub release_url: Option<String>,
}

/// A self-hosted `releases.json` manifest, still accepted through
/// `server.update_releases_url`.
#[derive(Debug, Clone, serde::Deserialize)]
pub(super) struct ReleasesManifest {
    pub stable: Option<ReleaseChannel>,
    pub unstable: Option<ReleaseChannel>,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(untagged)]
pub(super) enum ReleaseFeed {
    GitHub(Vec<GithubRelease>),
    Manifest(ReleasesManifest),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct LatestRelease {
    pub version: String,
    pub release_url: Option<String>,
}

impl ReleaseFeed {
    /// The newest release a build at `current` should be offered: stable
    /// builds only see stable releases, pre-release builds see both.
    pub(super) fn latest_for(&self, current: &str) -> Option<LatestRelease> {
        let include_pre_releases = is_pre_release(current);
        match self {
            Self::GitHub(releases) => newest_github_release(releases, include_pre_releases),
            Self::Manifest(manifest) => {
                let channel = if include_pre_releases {
                    manifest.unstable.as_ref().or(manifest.stable.as_ref())
                } else {
                    manifest.stable.as_ref()
                };
                channel.map(|release| LatestRelease {
                    version: normalize_version(&release.version),
                    release_url: release.release_url.clone(),
                })
            },
        }
    }
}

/// GitHub lists releases by creation date, which is not the version order
/// once a fix release is tagged on an older branch, so pick by version.
fn newest_github_release(
    releases: &[GithubRelease],
    include_pre_releases: bool,
) -> Option<LatestRelease> {
    releases
        .iter()
        .filter(|release| !release.draft)
        .filter(|release| include_pre_releases || !release.prerelease)
        .filter(|release| is_known_version(&release.tag_name))
        .fold(None::<&GithubRelease>, |best, release| match best {
            Some(best) if !is_newer_version(&release.tag_name, &best.tag_name) => Some(best),
            _ => Some(release),
        })
        .map(|release| LatestRelease {
            version: normalize_version(&release.tag_name),
            release_url: release.html_url.clone(),
        })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod tests {
    use super::*;

    fn github(json: &str) -> ReleaseFeed {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn parses_github_release_list() {
        let feed = github(
            r#"[{"tag_name":"20261201.01","html_url":"https://github.com/antre-ai/antre/releases/tag/20261201.01","draft":false,"prerelease":false,"assets":[]}]"#,
        );
        assert_eq!(
            feed.latest_for("20261101.01"),
            Some(LatestRelease {
                version: "20261201.01".into(),
                release_url: Some(
                    "https://github.com/antre-ai/antre/releases/tag/20261201.01".into()
                ),
            })
        );
    }

    #[test]
    fn empty_github_list_has_no_release() {
        assert_eq!(github("[]").latest_for("20261101.01"), None);
    }

    #[test]
    fn picks_highest_version_not_first_listed() {
        let feed = github(
            r#"[
                {"tag_name":"20261130.01","html_url":null},
                {"tag_name":"20261201.02","html_url":"https://example.com/2"},
                {"tag_name":"20261201.01","html_url":null}
            ]"#,
        );
        assert_eq!(
            feed.latest_for("20261101.01").map(|r| r.version),
            Some("20261201.02".into())
        );
    }

    #[test]
    fn orders_sequence_numbers_numerically() {
        let feed = github(r#"[{"tag_name":"20261201.9"},{"tag_name":"20261201.10"}]"#);
        assert_eq!(
            feed.latest_for("20261101.01").map(|r| r.version),
            Some("20261201.10".into())
        );
    }

    #[test]
    fn skips_drafts_and_unknown_tags() {
        let feed = github(
            r#"[
                {"tag_name":"20261205.01","draft":true},
                {"tag_name":"nightly"},
                {"tag_name":"20261201.01"}
            ]"#,
        );
        assert_eq!(
            feed.latest_for("20261101.01").map(|r| r.version),
            Some("20261201.01".into())
        );
    }

    #[test]
    fn stable_builds_skip_pre_releases() {
        let feed =
            github(r#"[{"tag_name":"20261205.01","prerelease":true},{"tag_name":"20261201.01"}]"#);
        assert_eq!(
            feed.latest_for("20261101.01").map(|r| r.version),
            Some("20261201.01".into())
        );
        assert_eq!(
            feed.latest_for("0.11.0-rc.1").map(|r| r.version),
            Some("20261205.01".into())
        );
    }

    #[test]
    fn strips_v_prefix_from_tags() {
        let feed = github(r#"[{"tag_name":"v0.11.0"}]"#);
        assert_eq!(
            feed.latest_for("0.10.0").map(|r| r.version),
            Some("0.11.0".into())
        );
    }

    #[test]
    fn parses_releases_manifest() {
        let feed: ReleaseFeed = serde_json::from_str(
            r#"{"stable":{"version":"20261201.01","release_url":"https://example.com/s"},
                "unstable":{"version":"0.11.0-rc.2","release_url":"https://example.com/u"}}"#,
        )
        .unwrap();
        assert_eq!(
            feed.latest_for("20261101.01").map(|r| r.version),
            Some("20261201.01".into())
        );
        assert_eq!(
            feed.latest_for("0.11.0-rc.1").map(|r| r.release_url),
            Some(Some("https://example.com/u".into()))
        );
    }

    #[test]
    fn manifest_pre_release_falls_back_to_stable() {
        let feed: ReleaseFeed =
            serde_json::from_str(r#"{"stable":{"version":"20261201.01"}}"#).unwrap();
        assert_eq!(
            feed.latest_for("0.11.0-rc.1").map(|r| r.version),
            Some("20261201.01".into())
        );
    }

    #[test]
    fn rejects_unrelated_json() {
        assert!(serde_json::from_str::<ReleaseFeed>(r#""not a feed""#).is_err());
        assert!(serde_json::from_str::<ReleaseFeed>(r#"[{"name":"x"}]"#).is_err());
    }
}
