use std::path::Path;

use serde::Serialize;

use {super::command::Git, crate::Result};

/// A remote's location on a forge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRepo {
    pub host: String,
    pub owner: String,
    pub repo: String,
    /// Whether git reaches it over HTTPS, so a token can authenticate a push.
    pub https: bool,
}

/// The URL of `remote`, `None` when it is not configured.
pub async fn remote_url(dir: &Path, remote: &str) -> Result<Option<String>> {
    let output = Git::new(["remote", "get-url", remote])
        .run(dir, "git remote get-url")
        .await?;
    Ok(output
        .success
        .then(|| output.stdout.trim().to_string())
        .filter(|url| !url.is_empty()))
}

/// Parse `https://host/owner/repo(.git)`, `ssh://git@host(:port)/owner/repo`
/// and scp-like `git@host:owner/repo` URLs.
#[must_use]
pub fn parse_remote(url: &str) -> Option<RemoteRepo> {
    let url = url.trim();
    let (https, rest) = if let Some(rest) = url.strip_prefix("https://") {
        (true, rest)
    } else if let Some(rest) = url.strip_prefix("ssh://") {
        (false, rest)
    } else if let Some(rest) = url.strip_prefix("git://") {
        (false, rest)
    } else if !url.contains("://") && url.contains(':') {
        let (host, path) = url.split_once(':')?;
        return from_parts(host, path, false);
    } else {
        return None;
    };
    let (authority, path) = rest.split_once('/')?;
    from_parts(authority, path, https)
}

fn from_parts(authority: &str, path: &str, https: bool) -> Option<RemoteRepo> {
    let host = authority.rsplit('@').next()?;
    let host = host.split(':').next()?.to_ascii_lowercase();
    let mut segments = path.trim_matches('/').split('/');
    let owner = segments.next()?.to_string();
    let repo = segments.next()?.trim_end_matches(".git").to_string();
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.'))
    };
    if segments.next().is_some() || host.is_empty() || !valid(&owner) || !valid(&repo) {
        return None;
    }
    Some(RemoteRepo {
        host,
        owner,
        repo,
        https,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn common_remote_urls_are_parsed() {
        let https = parse_remote("https://github.com/antre-ai/antre.git").unwrap();
        assert_eq!(
            (
                https.host.as_str(),
                https.owner.as_str(),
                https.repo.as_str()
            ),
            ("github.com", "antre-ai", "antre")
        );
        assert!(https.https);
        let token_url = parse_remote("https://x-access-token:abc@GitHub.com/o/r").unwrap();
        assert_eq!(token_url.host, "github.com");
        let scp = parse_remote("git@github.com:o/r.git").unwrap();
        assert!(!scp.https);
        assert_eq!(scp.repo, "r");
        let ssh = parse_remote("ssh://git@ghe.example.com:2222/team/app").unwrap();
        assert_eq!(ssh.host, "ghe.example.com");
        assert_eq!(ssh.owner, "team");
    }

    #[test]
    fn local_and_odd_remotes_are_rejected() {
        for url in [
            "/srv/git/repo.git",
            "file:///srv/repo",
            "https://github.com/only-owner",
            "https://gitlab.com/group/sub/repo",
            "https://github.com/o/r%2e",
        ] {
            assert!(parse_remote(url).is_none(), "{url} accepted");
        }
    }
}
