#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    super::*,
    crate::distribution::{
        index::{MinisignSigner, Release},
        minisign::testing::TestKey,
    },
};

const BUNDLE: &str = include_str!("../../tests/fixtures/sigstore/bundle_v3_github.whl.sigstore");
const ARTIFACT: &[u8] = include_bytes!("../../tests/fixtures/sigstore/bundle_v3_github.whl");

fn policy() -> TrustPolicy {
    TrustPolicy::production().unwrap()
}

fn release(archive: &[u8], commit: Option<&str>) -> Release {
    Release {
        version: "0.1.2".into(),
        sdk: "0.2".into(),
        url: "https://example.org/a.tar.zst".into(),
        sha256: hex::encode(Sha256::digest(archive)),
        size: archive.len() as u64,
        commit: commit.map(str::to_string),
        consent_hash: "0".repeat(64),
        yanked: false,
    }
}

fn entry(signer: Signer) -> Entry {
    Entry {
        id: ModId::parse("trailofbits.rfc8785").unwrap(),
        name: "x".into(),
        description: String::new(),
        tier: Tier::Verified,
        signer,
        versions: Vec::new(),
    }
}

fn sigstore_signer() -> Signer {
    Signer {
        sigstore: Some(sigstore::Identity {
            issuer: sigstore::GITHUB_ISSUER.into(),
            repository: "github.com/trailofbits/rfc8785.py".into(),
            workflow: ".github/workflows/release.yml".into(),
            refs: "refs/tags/v*".into(),
        }),
        minisign: None,
    }
}

#[test]
fn sigstore_release_is_accepted() {
    let commit = "d8b4a6445f38c48b9137a8099706d9b8073146e4";
    let verified = verify_release(
        &policy(),
        &entry(sigstore_signer()),
        &release(ARTIFACT, Some(commit)),
        ARTIFACT,
        &Signatures {
            sigstore: Some(BUNDLE.into()),
            minisign: None,
        },
    )
    .unwrap();
    assert_eq!(verified.signature.scheme, Scheme::Sigstore);
    assert_eq!(verified.signature.log_index, Some(79_605_083));
    assert_eq!(verified.tier, Tier::Verified);
}

#[test]
fn tampered_or_unsigned_archives_are_refused() {
    let signatures = Signatures {
        sigstore: Some(BUNDLE.into()),
        minisign: None,
    };
    let mut tampered = ARTIFACT.to_vec();
    tampered[10] ^= 1;
    let error = verify_release(
        &policy(),
        &entry(sigstore_signer()),
        &release(ARTIFACT, None),
        &tampered,
        &signatures,
    )
    .unwrap_err()
    .to_string();
    assert!(error.contains("tampered"), "{error}");

    let error = verify_release(
        &policy(),
        &entry(sigstore_signer()),
        &release(ARTIFACT, None),
        ARTIFACT,
        &Signatures::default(),
    )
    .unwrap_err()
    .to_string();
    assert!(error.contains("unsigned"), "{error}");

    // The index's hash matches but the signature is someone else's.
    let mut other = ARTIFACT.to_vec();
    other.push(0);
    let error = verify_release(
        &policy(),
        &entry(sigstore_signer()),
        &release(&other, None),
        &other,
        &signatures,
    )
    .unwrap_err()
    .to_string();
    assert!(error.contains("refused"), "{error}");

    let mut short = release(ARTIFACT, None);
    short.size += 1;
    assert!(
        verify_release(
            &policy(),
            &entry(sigstore_signer()),
            &short,
            ARTIFACT,
            &signatures
        )
        .is_err()
    );
}

#[test]
fn minisign_release_is_bound_to_id_and_version() {
    let key = TestKey::new(9);
    let signer = Signer {
        sigstore: None,
        minisign: Some(MinisignSigner { key: key.public() }),
    };
    let archive = b"archive bytes";
    let good = key.sign(archive, "antre-mod=trailofbits.rfc8785@0.1.2");
    let verified = verify_release(
        &policy(),
        &entry(signer.clone()),
        &release(archive, None),
        archive,
        &Signatures {
            sigstore: None,
            minisign: Some(good),
        },
    )
    .unwrap();
    assert_eq!(verified.signature.scheme, Scheme::Minisign);

    let replayed = key.sign(archive, "antre-mod=trailofbits.rfc8785@0.1.1");
    assert!(
        verify_release(
            &policy(),
            &entry(signer.clone()),
            &release(archive, None),
            archive,
            &Signatures {
                sigstore: None,
                minisign: Some(replayed),
            },
        )
        .is_err()
    );

    // A minisign signature does not help an entry that only names Sigstore.
    let error = verify_release(
        &policy(),
        &entry(sigstore_signer()),
        &release(archive, None),
        archive,
        &Signatures {
            sigstore: None,
            minisign: Some(key.sign(archive, "antre-mod=trailofbits.rfc8785@0.1.2")),
        },
    )
    .unwrap_err()
    .to_string();
    assert!(error.contains("unsigned"), "{error}");
}

#[test]
fn index_needs_the_pinned_workflow_or_the_recovery_key() {
    let key = TestKey::new(4);
    let text = crate::distribution::index::tests::sample(3, &key.public());

    // A real bundle from another workflow cannot sign the index.
    let error = verify_index(&policy(), &text, &Signatures {
        sigstore: Some(BUNDLE.into()),
        minisign: None,
    })
    .unwrap_err()
    .to_string();
    assert!(error.contains("registry index refused"), "{error}");

    assert!(verify_index(&policy(), &text, &Signatures::default()).is_err());

    // Without an embedded recovery key, a minisign signature is ignored.
    let signed = key.sign(text.as_bytes(), INDEX_BINDING);
    assert!(
        verify_index(&policy(), &text, &Signatures {
            sigstore: None,
            minisign: Some(signed.clone()),
        })
        .is_err()
    );

    let with_recovery = TrustPolicy {
        recovery_key: Some(minisign::PublicKey::parse(&key.public()).unwrap()),
        ..policy()
    };
    let (index, record) = verify_index(&with_recovery, &text, &Signatures {
        sigstore: None,
        minisign: Some(signed),
    })
    .unwrap();
    assert_eq!(index.serial, 3);
    assert_eq!(record.scheme, Scheme::Minisign);

    let wrong_binding = key.sign(text.as_bytes(), "antre-mod=acme.board@0.1.0");
    assert!(
        verify_index(&with_recovery, &text, &Signatures {
            sigstore: None,
            minisign: Some(wrong_binding),
        })
        .is_err()
    );
}

#[test]
fn production_policy_pins_the_registry_workflow() {
    let policy = policy();
    assert_eq!(policy.index_identity.repository, "github.com/antre-ai/mods");
    assert_eq!(
        policy.index_identity.workflow,
        ".github/workflows/publish.yml"
    );
    assert_eq!(policy.index_identity.refs, "refs/heads/main");
    assert!(policy.recovery_key.is_none());
}
