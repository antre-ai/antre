#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{fs, path::PathBuf, sync::Arc};

use crate::{
    Capability, ConsentState, InstallMode, ModId,
    failure::{StopReason, StoppedBy},
    service::{InstallOutcome, ModService, ModsSettings, UiEvent},
    skipped::SkippedPart,
    test_fixtures::test_limits,
    view::Effect,
};

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("../web/ui/e2e/fixtures/mods/{name}"))
}

struct Env {
    root: tempfile::TempDir,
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
        Self { root, service }
    }

    fn install(&self, name: &str) -> (ModId, String) {
        match self.service.install_local(&fixture(name)).unwrap() {
            InstallOutcome::Installed {
                id,
                consent: ConsentState::Pending { consent_hash, .. },
            } => (id, consent_hash.to_string()),
            other => panic!("unexpected {other:?}"),
        }
    }

    fn install_and_enable(&self, name: &str, deny: &[&str]) -> ModId {
        let (id, hash) = self.install(name);
        let deny: Vec<Capability> = deny.iter().map(|cap| cap.parse().unwrap()).collect();
        self.service
            .grant_partial(&id, &hash, &deny, InstallMode::Interactive)
            .unwrap();
        self.service.enable(&id).unwrap();
        id
    }
}

#[test]
fn ui_demo_draws_panels_status_and_commands() {
    let env = Env::new();
    let id = env.install_and_enable("ui-demo", &[]);
    let ui = env.service.ui_contributions();
    assert_eq!(ui.len(), 1);
    assert_eq!(ui[0].panels[0].id.as_str(), "main");
    assert_eq!(ui[0].status.len(), 2);
    assert_eq!(ui[0].commands[0].id.as_str(), "refresh");
    assert!(ui[0].has_settings);

    let panel = serde_json::to_value(env.service.render(&id, "panel.main").unwrap()).unwrap();
    assert_eq!(panel["type"], "stack");
    let status = serde_json::to_value(env.service.render(&id, "status.live").unwrap()).unwrap();
    assert_eq!(status["text"], "live");

    let reaction = env
        .service
        .ui_event(&id, "panel.main", &UiEvent {
            action: "hello".into(),
            ..UiEvent::default()
        })
        .unwrap();
    let view = serde_json::to_value(reaction.view.unwrap()).unwrap();
    assert_eq!(view["text"], "Hello, world", "default setting applies");
    assert!(matches!(reaction.effects[0], Effect::Toast { .. }));

    let command = env.service.run_command(&id, "refresh").unwrap();
    assert_eq!(command.effects.len(), 2);
}

#[test]
fn surfaces_and_commands_are_checked() {
    let env = Env::new();
    let id = env.install_and_enable("ui-demo", &[]);
    for surface in ["panel.other", "status.count", "tool.x", "panel."] {
        assert!(env.service.render(&id, surface).is_err(), "{surface}");
    }
    assert!(env.service.run_command(&id, "rm-rf").is_err());
    let bad_action = UiEvent {
        action: "has space".into(),
        ..UiEvent::default()
    };
    assert!(
        env.service
            .ui_event(&id, "panel.main", &bad_action)
            .is_err()
    );
    let other = ModId::parse("acme.other").unwrap();
    assert!(env.service.render(&other, "panel.main").is_err());
}

#[test]
fn settings_are_validated_and_reach_the_component() {
    let env = Env::new();
    let id = env.install_and_enable("ui-demo", &[]);
    let page = env.service.settings_view(&id).unwrap();
    assert_eq!(page.fields.len(), 2);
    assert_eq!(page.values["greeting"], "world");

    let saved = env
        .service
        .set_settings(
            &id,
            [("greeting".to_string(), serde_json::json!("Ada"))].into(),
        )
        .unwrap();
    assert_eq!(saved.values["greeting"], "Ada");
    let reaction = env
        .service
        .ui_event(&id, "panel.main", &UiEvent {
            action: "hello".into(),
            ..UiEvent::default()
        })
        .unwrap();
    assert_eq!(
        serde_json::to_value(reaction.view.unwrap()).unwrap()["text"],
        "Hello, Ada"
    );

    for (key, value) in [
        ("token", serde_json::json!("x")),
        ("sort", serde_json::json!("random")),
        ("greeting", serde_json::json!(3)),
    ] {
        assert!(
            env.service
                .set_settings(&id, [(key.to_string(), value)].into())
                .is_err(),
            "{key}"
        );
    }
    let reset = env
        .service
        .set_settings(
            &id,
            [("greeting".to_string(), serde_json::Value::Null)].into(),
        )
        .unwrap();
    assert_eq!(reset.values["greeting"], "world");
    assert!(
        env.root
            .path()
            .join("mods/settings/acme.ui-demo.json")
            .exists()
    );
}

#[test]
fn refused_capabilities_disable_their_contributions() {
    let env = Env::new();
    let id = env.install_and_enable("ui-demo", &["ui:notify", "ui:pane"]);
    let ui = env.service.ui_contributions();
    assert!(ui[0].panels.is_empty(), "panels need ui:pane");
    assert_eq!(ui[0].status.len(), 2);
    assert!(env.service.render(&id, "panel.main").is_err());

    // Toasts are dropped without ui:notify, and openPanel without ui:pane.
    let command = env.service.run_command(&id, "refresh").unwrap();
    assert!(command.effects.is_empty(), "{:?}", command.effects);

    let info = env.service.get(&id).unwrap();
    assert_eq!(info.denied.len(), 2);
    assert!(info.skipped.iter().any(|reason| reason.contains("ui:pane")));
    assert_eq!(info.skipped_parts, [
        SkippedPart::Panels,
        SkippedPart::Toasts
    ]);
    let sent = serde_json::to_value(&info).unwrap();
    assert_eq!(sent["skipped"][1], "toasts need `ui:notify`");
    assert_eq!(
        sent["skippedParts"][1],
        serde_json::json!({"part": "toasts"})
    );
    assert!(info.consent.is_granted());
}

#[test]
fn a_denial_outside_the_set_is_refused() {
    let env = Env::new();
    let (id, hash) = env.install("ui-demo");
    let error = env
        .service
        .grant_partial(&id, &hash, &[Capability::Exec], InstallMode::Interactive)
        .unwrap_err();
    assert!(error.to_string().contains("not part of the approved set"));
}

#[test]
fn dependencies_gate_enable_and_cascade_on_disable() {
    let env = Env::new();
    let (addon, addon_hash) = env.install("ui-addon");
    env.service
        .grant(&addon, &addon_hash, InstallMode::Interactive)
        .unwrap();
    let error = env.service.enable(&addon).unwrap_err().to_string();
    assert!(error.contains("needs acme.ui-demo ^0.2"), "{error}");
    let info = env.service.get(&addon).unwrap();
    assert!(info.dependencies[0].problem.is_some());

    let demo = env.install_and_enable("ui-demo", &[]);
    env.service.enable(&addon).unwrap();
    assert!(
        env.service.get(&addon).unwrap().dependencies[0]
            .problem
            .is_none()
    );

    env.service.disable(&demo).unwrap();
    let addon_info = env.service.get(&addon).unwrap();
    assert!(!addon_info.enabled);
    assert!(
        addon_info
            .error
            .as_deref()
            .is_some_and(|error| error.contains("acme.ui-demo was disabled"))
    );
    assert_eq!(
        addon_info.stopped_by,
        Some(StoppedBy {
            id: demo.clone(),
            reason: StopReason::Disabled,
        })
    );

    env.service.enable(&demo).unwrap();
    env.service.enable(&addon).unwrap();
    env.service.uninstall(&demo).unwrap();
    assert!(!env.service.get(&addon).unwrap().enabled);
}

#[test]
fn ui_manifest_without_matching_export_is_refused() {
    let env = Env::new();
    let package = env.root.path().join("broken");
    fs::create_dir_all(package.join("server")).unwrap();
    let manifest = fs::read_to_string(fixture("ui-demo").join("antre-mod.toml"))
        .unwrap()
        .replace("id          = \"acme.ui-demo\"", "id = \"acme.broken\"");
    let manifest =
        format!("{manifest}\n[[contributes.tools]]\nname = \"t\"\ndescription = \"d\"\n");
    fs::write(package.join("antre-mod.toml"), manifest).unwrap();
    fs::copy(
        fixture("ui-demo").join("server/ui_demo.wasm"),
        package.join("server/ui_demo.wasm"),
    )
    .unwrap();
    let error = env.service.install_local(&package).unwrap_err().to_string();
    assert!(error.contains("antre:mods/tools@0.2.0"), "{error}");
}
