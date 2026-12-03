#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

pub(crate) fn sample(serial: u64, minisign_key: &str) -> String {
    format!(
        r#"schema = 1
serial = {serial}
generated = 2026-12-01T00:00:00Z
expires = 2027-01-01T00:00:00Z

[[mods]]
id = "acme.board"
name = "Board"
description = "A board."
tier = "verified"

[mods.signer.sigstore]
repository = "github.com/acme/board"
workflow = ".github/workflows/release.yml"

[mods.signer.minisign]
key = "{minisign_key}"

[[mods.versions]]
version = "0.1.0"
sdk = "0.2"
url = "https://example.org/acme.board-0.1.0.tar.zst"
sha256 = "{zero}"
size = 10
commit = "{commit}"
consent_hash = "{zero}"

[[mods.versions]]
version = "0.3.0"
sdk = "0.2"
url = "https://example.org/acme.board-0.3.0.tar.zst"
sha256 = "{zero}"
size = 10
commit = "{commit}"
consent_hash = "{zero}"
yanked = true

[[mods.versions]]
version = "0.2.0"
sdk = "0.2"
url = "https://example.org/acme.board-0.2.0.tar.zst"
sha256 = "{zero}"
size = 10
commit = "{commit}"
consent_hash = "{zero}"
"#,
        zero = "0".repeat(64),
        commit = "a".repeat(40),
    )
}

fn key() -> String {
    crate::distribution::minisign::testing::TestKey::new(3).public()
}

#[test]
fn parses_and_picks_latest_unyanked() {
    let index = Index::parse(&sample(4, &key())).unwrap();
    let entry = index.entry(&ModId::parse("acme.board").unwrap()).unwrap();
    assert_eq!(entry.tier, Tier::Verified);
    assert_eq!(entry.latest().unwrap().version, "0.2.0");
    assert!(entry.release("0.3.0").is_none(), "yanked");
    assert_eq!(
        entry.signer.sigstore.as_ref().unwrap().issuer,
        crate::distribution::sigstore::GITHUB_ISSUER
    );
}

#[test]
fn rollback_and_expiry() {
    let index = Index::parse(&sample(4, &key())).unwrap();
    let before = OffsetDateTime::from_unix_timestamp(1_797_292_800).unwrap();
    let after = OffsetDateTime::from_unix_timestamp(1_801_440_000).unwrap();
    index.check_freshness(None, before, false).unwrap();
    index.check_freshness(Some(4), before, false).unwrap();
    let rollback = index.check_freshness(Some(5), before, false).unwrap_err();
    assert!(rollback.to_string().contains("rollback"));
    assert!(index.check_freshness(Some(3), after, false).is_err());
    index.check_freshness(Some(3), after, true).unwrap();
    assert!(index.is_stale(after));
}

#[test]
fn invalid_indexes_are_refused() {
    let good = sample(1, &key());
    let commit = "a".repeat(40);
    let cases = [
        ("schema = 1", "schema = 2".to_string()),
        (
            "https://example.org/acme.board-0.1.0",
            "http://example.org/acme.board-0.1.0".to_string(),
        ),
        (
            &*format!("commit = \"{commit}\"\nconsent_hash"),
            "consent_hash".to_string(),
        ),
        ("id = \"acme.board\"", "id = \"core.board\"".to_string()),
        (
            "workflow = \".github/workflows/release.yml\"",
            "workflow = \"release.yml\"".to_string(),
        ),
        ("version = \"0.1.0\"", "version = \"one\"".to_string()),
    ];
    for (from, to) in cases {
        assert!(good.contains(from), "{from}");
        let text = good.replacen(from, &to, 1);
        assert!(Index::parse(&text).is_err(), "accepted {to}");
    }
    assert!(Index::parse(&format!("{good}\nunknown = 1\n")).is_err());
    let no_signer = good
        .replace("[mods.signer.sigstore]\nrepository = \"github.com/acme/board\"\nworkflow = \".github/workflows/release.yml\"\n", "")
        .replace(&format!("[mods.signer.minisign]\nkey = \"{}\"\n", key()), "[mods.signer]\n");
    assert!(Index::parse(&no_signer).is_err());
}

#[test]
fn signer_changes() {
    let sigstore = Identity {
        issuer: "https://token.actions.githubusercontent.com".into(),
        repository: "github.com/acme/board".into(),
        workflow: ".github/workflows/release.yml".into(),
        refs: "refs/tags/v*".into(),
    };
    let old = Signer {
        sigstore: Some(sigstore.clone()),
        minisign: None,
    };
    let added = Signer {
        sigstore: Some(sigstore.clone()),
        minisign: Some(MinisignSigner { key: key() }),
    };
    assert!(old.is_kept_by(&added), "adding a scheme is not a change");
    assert!(!added.is_kept_by(&old), "removing a scheme is");
    let moved = Signer {
        sigstore: Some(Identity {
            repository: "github.com/evil/board".into(),
            ..sigstore
        }),
        minisign: None,
    };
    assert!(!old.is_kept_by(&moved));
}

/// The registry repository's build script must produce what this parser
/// accepts (`plans/registry/antre-mods/scripts/build_index.py`).
#[test]
fn registry_example_index_parses() {
    let text = include_str!("../../../../plans/registry/antre-mods/examples/index.example.toml");
    let index = Index::parse(text).unwrap();
    assert_eq!(index.serial, 1);
    let entry = index
        .entry(&ModId::parse("acme.github-prs").unwrap())
        .unwrap();
    assert_eq!(entry.latest().unwrap().version, "0.2.0");
    assert_eq!(entry.signer.sigstore.as_ref().unwrap().refs, "refs/tags/v*");
}
