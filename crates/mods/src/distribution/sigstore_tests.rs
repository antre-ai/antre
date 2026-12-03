#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

const BUNDLE: &str = include_str!("../../tests/fixtures/sigstore/bundle_v3_github.whl.sigstore");
const ARTIFACT: &[u8] = include_bytes!("../../tests/fixtures/sigstore/bundle_v3_github.whl");
const COMMIT: &str = "d8b4a6445f38c48b9137a8099706d9b8073146e4";

fn identity() -> Identity {
    Identity {
        issuer: GITHUB_ISSUER.into(),
        repository: "github.com/trailofbits/rfc8785.py".into(),
        workflow: ".github/workflows/release.yml".into(),
        refs: "refs/tags/v*".into(),
    }
}

fn root() -> TrustRoot {
    TrustRoot::public_good().unwrap()
}

fn edit(change: impl FnOnce(&mut serde_json::Value)) -> String {
    let mut value: serde_json::Value = serde_json::from_str(BUNDLE).unwrap();
    change(&mut value);
    value.to_string()
}

fn entry(value: &mut serde_json::Value) -> &mut serde_json::Value {
    &mut value["verificationMaterial"]["tlogEntries"][0]
}

fn flip_b64(value: &mut serde_json::Value) {
    let engine = base64::engine::general_purpose::STANDARD;
    let mut bytes = engine.decode(value.as_str().unwrap()).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    *value = serde_json::Value::String(engine.encode(bytes));
}

#[test]
fn real_github_bundle_verifies() {
    let verified = verify(&root(), BUNDLE, ARTIFACT, &identity(), Some(COMMIT)).unwrap();
    assert_eq!(
        verified.identity,
        "https://github.com/trailofbits/rfc8785.py/.github/workflows/release.yml@refs/tags/v0.1.2"
    );
    assert_eq!(verified.log_index, 79_605_083);
    // Without a pinned commit (git URL installs pin it later).
    verify(&root(), BUNDLE, ARTIFACT, &identity(), None).unwrap();
}

#[test]
fn identity_mismatches_are_refused() {
    let cases: Vec<(Identity, Option<&str>, &str)> = vec![
        (
            Identity {
                repository: "github.com/evil/rfc8785.py".into(),
                ..identity()
            },
            Some(COMMIT),
            "expected a run of",
        ),
        (
            Identity {
                workflow: ".github/workflows/other.yml".into(),
                ..identity()
            },
            Some(COMMIT),
            "expected a run of",
        ),
        (
            Identity {
                refs: "refs/heads/*".into(),
                ..identity()
            },
            Some(COMMIT),
            "does not match",
        ),
        (
            Identity {
                issuer: "https://accounts.google.com".into(),
                ..identity()
            },
            Some(COMMIT),
            "issued for",
        ),
        (
            identity(),
            Some("0000000000000000000000000000000000000000"),
            "signed at commit",
        ),
    ];
    for (who, commit, needle) in cases {
        let error = verify(&root(), BUNDLE, ARTIFACT, &who, commit)
            .unwrap_err()
            .to_string();
        assert!(error.contains(needle), "{needle}: {error}");
    }
}

#[test]
fn another_artifact_is_refused() {
    let mut other = ARTIFACT.to_vec();
    other[100] ^= 1;
    let error = verify(&root(), BUNDLE, &other, &identity(), Some(COMMIT))
        .unwrap_err()
        .to_string();
    assert!(error.contains("another artifact"), "{error}");
}

#[test]
fn a_bundle_without_log_entry_is_refused() {
    let bundle = edit(|value| value["verificationMaterial"]["tlogEntries"] = serde_json::json!([]));
    let error = verify(&root(), &bundle, ARTIFACT, &identity(), Some(COMMIT))
        .unwrap_err()
        .to_string();
    assert!(error.contains("no transparency log entry"), "{error}");
}

#[test]
fn tampered_log_proofs_are_refused() {
    let tampered_set = edit(|value| {
        flip_b64(&mut entry(value)["inclusionPromise"]["signedEntryTimestamp"]);
    });
    assert!(verify(&root(), &tampered_set, ARTIFACT, &identity(), Some(COMMIT)).is_err());

    let tampered_proof = edit(|value| {
        flip_b64(&mut entry(value)["inclusionProof"]["hashes"][0]);
    });
    assert!(
        verify(
            &root(),
            &tampered_proof,
            ARTIFACT,
            &identity(),
            Some(COMMIT)
        )
        .is_err()
    );

    let moved_time = edit(|value| {
        entry(value)["integratedTime"] = serde_json::json!("1710888077");
    });
    assert!(verify(&root(), &moved_time, ARTIFACT, &identity(), Some(COMMIT)).is_err());

    // Either proof is enough on its own.
    let promise_only = edit(|value| {
        entry(value)
            .as_object_mut()
            .unwrap()
            .remove("inclusionProof");
    });
    verify(&root(), &promise_only, ARTIFACT, &identity(), Some(COMMIT)).unwrap();
    let proof_only = edit(|value| {
        entry(value)
            .as_object_mut()
            .unwrap()
            .remove("inclusionPromise");
    });
    verify(&root(), &proof_only, ARTIFACT, &identity(), Some(COMMIT)).unwrap();
    let neither = edit(|value| {
        let object = entry(value).as_object_mut().unwrap();
        object.remove("inclusionProof");
        object.remove("inclusionPromise");
    });
    assert!(verify(&root(), &neither, ARTIFACT, &identity(), Some(COMMIT)).is_err());
}

#[test]
fn tampered_signature_or_body_is_refused() {
    let signature = edit(|value| flip_b64(&mut value["messageSignature"]["signature"]));
    assert!(verify(&root(), &signature, ARTIFACT, &identity(), Some(COMMIT)).is_err());
    let body = edit(|value| flip_b64(&mut entry(value)["canonicalizedBody"]));
    assert!(verify(&root(), &body, ARTIFACT, &identity(), Some(COMMIT)).is_err());
}

#[test]
fn an_unknown_trust_root_refuses_everything() {
    let real = root();
    let no_authority = TrustRoot::from_parts(real.logs.clone(), vec![
        super::super::trust_root::Authority {
            chain: vec![real.authorities[0].chain[0].clone()],
            validity: Default::default(),
        },
    ]);
    let error = verify(&no_authority, BUNDLE, ARTIFACT, &identity(), Some(COMMIT))
        .unwrap_err()
        .to_string();
    assert!(error.contains("does not chain"), "{error}");

    let no_log = TrustRoot::from_parts(Vec::new(), real.authorities.clone());
    let error = verify(&no_log, BUNDLE, ARTIFACT, &identity(), Some(COMMIT))
        .unwrap_err()
        .to_string();
    assert!(
        error.contains("log this trust root does not know"),
        "{error}"
    );
}

#[test]
fn globs_and_identity_validation() {
    assert!(glob_matches("refs/tags/v*", "refs/tags/v1.2.3"));
    assert!(!glob_matches("refs/tags/v*", "refs/heads/main"));
    assert!(glob_matches("refs/heads/main", "refs/heads/main"));
    assert!(!glob_matches("refs/heads/main", "refs/heads/main2"));
    assert!(glob_matches("refs/*/release-*", "refs/tags/release-1"));
    assert!(!glob_matches("refs/tags/v*.0", "refs/tags/v1.1"));
    assert!(!glob_matches("a*a", "a"));

    assert!(identity().validate().is_ok());
    for bad in [
        Identity {
            repository: "github.com/acme".into(),
            ..identity()
        },
        Identity {
            workflow: "release.yml".into(),
            ..identity()
        },
        Identity {
            workflow: ".github/workflows/../x.yml".into(),
            ..identity()
        },
        Identity {
            issuer: "http://insecure".into(),
            ..identity()
        },
        Identity {
            refs: "*".into(),
            ..identity()
        },
    ] {
        assert!(bad.validate().is_err(), "{bad:?}");
    }
}

#[test]
fn inclusion_root_follows_rfc9162() {
    let leaf = |byte: u8| -> [u8; 32] {
        let mut hasher = Sha256::new();
        hasher.update([0u8, byte]);
        hasher.finalize().into()
    };
    let (a, b, c) = (leaf(1), leaf(2), leaf(3));
    let ab = hash_children(&a, &b);
    let root = hash_children(&ab, &c);
    assert_eq!(
        inclusion_root(0, 3, a, &[b.to_vec(), c.to_vec()]),
        Some(root)
    );
    assert_eq!(inclusion_root(2, 3, c, &[ab.to_vec()]), Some(root));
    assert_eq!(inclusion_root(3, 3, c, &[ab.to_vec()]), None);
    assert_ne!(
        inclusion_root(1, 3, a, &[b.to_vec(), c.to_vec()]),
        Some(root)
    );
}
