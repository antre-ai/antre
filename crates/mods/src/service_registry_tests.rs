#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{fs, path::PathBuf, sync::Arc};

use {
    super::*,
    crate::{
        ConsentState, InstallMode,
        distribution::{
            archive,
            index::{Entry, MinisignSigner, Release, Signer, Tier},
            minisign::testing::TestKey,
            verify::{self, INDEX_BINDING, Scheme, Signatures, TrustPolicy},
        },
        manifest::ModManifest,
        service::{ModsSettings, TrustTier},
        test_fixtures::test_limits,
    },
};

const REGISTRY: &str = "https://antre-ai.github.io/mods";

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("../web/ui/e2e/fixtures/mods/{name}"))
}

/// The ui-demo fixture packaged at `version`.
fn release_archive(version: &str) -> (Vec<u8>, String) {
    let manifest = fs::read_to_string(fixture("ui-demo").join("antre-mod.toml"))
        .unwrap()
        .replace(
            "version     = \"0.2.0\"",
            &format!("version = \"{version}\""),
        );
    let wasm = fs::read(fixture("ui-demo").join("server/ui_demo.wasm")).unwrap();
    let consent = ModManifest::parse(&manifest)
        .unwrap()
        .capabilities()
        .consent_hash()
        .to_string();
    (
        archive::build(&[
            ("antre-mod.toml", manifest.as_bytes()),
            ("server/ui_demo.wasm", &wasm),
        ]),
        consent,
    )
}

fn entry(key: &TestKey, tier: Tier) -> Entry {
    Entry {
        id: ModId::parse("acme.ui-demo").unwrap(),
        name: "UI demo".into(),
        description: String::new(),
        tier,
        signer: Signer {
            sigstore: None,
            minisign: Some(MinisignSigner { key: key.public() }),
        },
        versions: Vec::new(),
    }
}

fn release(archive: &[u8], version: &str, consent: &str) -> Release {
    Release {
        version: version.into(),
        sdk: "0.2".into(),
        url: format!("{REGISTRY}/acme.ui-demo-{version}.tar.zst"),
        sha256: hex::encode(<sha2::Sha256 as sha2::Digest>::digest(archive)),
        size: archive.len() as u64,
        commit: None,
        consent_hash: consent.into(),
        yanked: false,
    }
}

struct Env {
    _root: tempfile::TempDir,
    service: Arc<ModService>,
}

impl Env {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let service = ModService::open(ModsSettings {
            limits: test_limits(),
            ..ModsSettings::new(root.path().join("mods"))
        })
        .unwrap();
        Self {
            _root: root,
            service,
        }
    }

    fn install(&self, key: &TestKey, version: &str, tier: Tier) -> Result<InstallOutcome> {
        let (bytes, consent) = release_archive(version);
        let entry = entry(key, tier);
        let release = release(&bytes, version, &consent);
        let signature = key.sign(&bytes, &format!("antre-mod=acme.ui-demo@{version}"));
        let verified = verify::verify_release(
            &TrustPolicy::production().unwrap(),
            &entry,
            &release,
            &bytes,
            &Signatures {
                sigstore: None,
                minisign: Some(signature),
            },
        )?;
        self.service.install_release(
            REGISTRY,
            &bytes,
            &ExpectedRelease::of(&entry, &release),
            verified,
        )
    }
}

fn grant_all(service: &ModService, outcome: &InstallOutcome) {
    let (id, hash) = match outcome {
        InstallOutcome::Installed {
            id,
            consent: ConsentState::Pending { consent_hash, .. },
        }
        | InstallOutcome::UpdatePending {
            id,
            consent: ConsentState::Pending { consent_hash, .. },
        } => (id.clone(), consent_hash.to_string()),
        InstallOutcome::UpdatePending { id, .. } => {
            let info = service.get(id).unwrap();
            (
                id.clone(),
                info.pending_update.unwrap().consent_hash.to_string(),
            )
        },
        other => panic!("unexpected {other:?}"),
    };
    service.grant(&id, &hash, InstallMode::Interactive).unwrap();
}

#[test]
fn registry_install_records_provenance() {
    let env = Env::new();
    let key = TestKey::new(11);
    let outcome = env.install(&key, "0.2.0", Tier::Verified).unwrap();
    assert!(matches!(outcome, InstallOutcome::Installed { .. }));
    let info = env
        .service
        .get(&ModId::parse("acme.ui-demo").unwrap())
        .unwrap();
    assert_eq!(info.trust, TrustTier::Verified);
    assert_eq!(info.signature.as_ref().unwrap().scheme, Scheme::Minisign);
    assert!(matches!(info.source, ModSource::Registry { .. }));
    assert!(!info.enabled, "registry installs grant nothing either");
}

#[test]
fn same_signer_update_applies_and_signer_change_waits() {
    let env = Env::new();
    let key = TestKey::new(11);
    let id = ModId::parse("acme.ui-demo").unwrap();
    let installed = env.install(&key, "0.2.0", Tier::Registry).unwrap();
    grant_all(&env.service, &installed);

    let updated = env.install(&key, "0.2.1", Tier::Registry).unwrap();
    assert!(
        matches!(updated, InstallOutcome::Updated { .. }),
        "{updated:?}"
    );

    let thief = TestKey::new(12);
    let moved = env.install(&thief, "0.2.2", Tier::Registry).unwrap();
    assert!(
        matches!(moved, InstallOutcome::UpdatePending { .. }),
        "{moved:?}"
    );
    let info = env.service.get(&id).unwrap();
    assert_eq!(info.version, "0.2.1", "the old version keeps running");
    assert!(info.pending_update.as_ref().unwrap().signer_changed);

    grant_all(&env.service, &moved);
    assert_eq!(env.service.get(&id).unwrap().version, "0.2.2");
}

#[test]
fn local_folder_over_a_registry_mod_waits_for_consent() {
    let env = Env::new();
    let key = TestKey::new(11);
    let installed = env.install(&key, "0.1.0", Tier::Registry).unwrap();
    grant_all(&env.service, &installed);
    let outcome = env.service.install_local(&fixture("ui-demo")).unwrap();
    assert!(
        matches!(outcome, InstallOutcome::UpdatePending { .. }),
        "{outcome:?}"
    );
}

#[test]
fn index_promises_are_checked_against_the_archive() {
    let env = Env::new();
    let key = TestKey::new(11);
    let (bytes, consent) = release_archive("0.2.0");
    let entry = entry(&key, Tier::Registry);
    let signature = key.sign(&bytes, "antre-mod=acme.ui-demo@0.2.0");
    let signatures = Signatures {
        sigstore: None,
        minisign: Some(signature),
    };
    let policy = TrustPolicy::production().unwrap();

    let honest = release(&bytes, "0.2.0", &consent);
    let verified = verify::verify_release(&policy, &entry, &honest, &bytes, &signatures).unwrap();
    let lying = ExpectedRelease {
        consent_hash: "0".repeat(64),
        ..ExpectedRelease::of(&entry, &honest)
    };
    let error = env
        .service
        .install_release(REGISTRY, &bytes, &lying, verified.clone())
        .unwrap_err()
        .to_string();
    assert!(error.contains("other capabilities"), "{error}");

    let wrong_version = ExpectedRelease {
        version: "9.9.9".into(),
        ..ExpectedRelease::of(&entry, &honest)
    };
    let error = env
        .service
        .install_release(REGISTRY, &bytes, &wrong_version, verified)
        .unwrap_err()
        .to_string();
    assert!(error.contains("the index promised"), "{error}");
    assert!(env.service.list().is_empty());
}

#[test]
fn index_serial_never_goes_back() {
    let env = Env::new();
    let key = TestKey::new(5);
    let policy = TrustPolicy {
        recovery_key: Some(crate::distribution::minisign::PublicKey::parse(&key.public()).unwrap()),
        ..TrustPolicy::production().unwrap()
    };
    let signed = |serial: u64| {
        let text = crate::distribution::index::tests::sample(serial, &key.public());
        let signatures = Signatures {
            sigstore: None,
            minisign: Some(key.sign(text.as_bytes(), INDEX_BINDING)),
        };
        (text, signatures)
    };
    let now = OffsetDateTime::from_unix_timestamp(1_797_292_800).unwrap();
    let (text, signatures) = signed(5);
    env.service
        .accept_index(&policy, &text, &signatures, now)
        .unwrap();
    assert_eq!(env.service.registry_serial(), Some(5));

    let (old, old_signatures) = signed(4);
    let error = env
        .service
        .accept_index(&policy, &old, &old_signatures, now)
        .unwrap_err()
        .to_string();
    assert!(error.contains("rollback"), "{error}");

    let (newer, newer_signatures) = signed(6);
    let index = env
        .service
        .accept_index(&policy, &newer, &newer_signatures, now)
        .unwrap();
    assert_eq!(env.service.registry_serial(), Some(6));
    assert!(require_fresh(&index, now).is_ok());
    let later = OffsetDateTime::from_unix_timestamp(1_801_440_000).unwrap();
    assert!(require_fresh(&index, later).is_err());

    // Tampering with a signed index is refused.
    let tampered = newer.replace("A board.", "A trap.");
    assert!(
        env.service
            .accept_index(&policy, &tampered, &newer_signatures, now)
            .is_err()
    );
}

#[test]
fn updates_list_newer_registry_releases() {
    let env = Env::new();
    let key = TestKey::new(11);
    let installed = env.install(&key, "0.1.0", Tier::Registry).unwrap();
    grant_all(&env.service, &installed);
    let text = crate::distribution::index::tests::sample(1, &key.public())
        .replace("acme.board", "acme.ui-demo");
    let index = Index::parse(&text).unwrap();
    let updates = env.service.updates(&index);
    assert_eq!(updates.len(), 1);
    assert_eq!(updates[0].available, "0.2.0");
    assert!(matches!(
        env.service.installed_source(&updates[0].id).unwrap(),
        ModSource::Registry { .. }
    ));
}
