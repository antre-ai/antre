#![allow(clippy::unwrap_used, clippy::expect_used)]

use crate::{Capability, capability::UiSurface, manifest::ModManifest};

pub(crate) const UI_DEMO: &str = r#"
schema = 1
id = "acme.board"
version = "0.2.0"
name = "Board"
sdk = "0.2"

[server]
component = "server/board.wasm"

[capabilities]
notify = true

[dependencies]
"acme.base" = "^0.1"

[[contributes.panels]]
id = "main"
title = "Board"
icon = "list"

[[contributes.status]]
id = "count"
text = "Board"
tooltip = "Open the board"
command = "refresh"

[[contributes.status]]
id = "live"
dynamic = true

[[contributes.commands]]
id = "refresh"
title = "Refresh the board"
keywords = ["reload"]

[[contributes.settings]]
key = "repo"
label = "Repository"
type = "string"
placeholder = "owner/name"

[[contributes.settings]]
key = "limit"
label = "Limit"
type = "number"
default = 10
min = 1
max = 50

[[contributes.settings]]
key = "compact"
label = "Compact"
type = "boolean"

[[contributes.settings]]
key = "sort"
label = "Sort"
type = "select"
default = "new"
options = [{ value = "new", label = "Newest" }, { value = "old", label = "Oldest" }]

[[contributes.hooks]]
id = "writes"
events = ["PreToolUse"]
matcher = "Write|Edit"
"#;

fn with(replace: &str, by: &str) -> String {
    assert!(UI_DEMO.contains(replace), "{replace}");
    UI_DEMO.replacen(replace, by, 1)
}

#[test]
fn parses_ui_contributions() {
    let manifest = ModManifest::parse(UI_DEMO).unwrap();
    assert_eq!(manifest.ui.panels[0].id.as_str(), "main");
    assert_eq!(manifest.ui.status.len(), 2);
    assert_eq!(
        manifest.ui.status[0].command.as_ref().unwrap().as_str(),
        "refresh"
    );
    assert_eq!(manifest.ui.commands[0].keywords, vec!["reload"]);
    assert_eq!(manifest.ui.settings.len(), 4);
    assert_eq!(manifest.hooks[0].matcher.as_deref(), Some("Write|Edit"));
    assert_eq!(manifest.dependencies[0].id.to_string(), "acme.base");
    let caps: Vec<String> = manifest
        .capabilities()
        .iter()
        .map(ToString::to_string)
        .collect();
    for cap in [
        "ui:pane",
        "ui:status",
        "ui:palette",
        "ui:settings",
        "ui:notify",
    ] {
        assert!(caps.contains(&cap.to_string()), "{cap} in {caps:?}");
    }
}

#[test]
fn ui_capabilities_round_trip_and_are_low_risk() {
    for surface in ["pane", "status", "palette", "settings", "notify"] {
        let capability: Capability = format!("ui:{surface}").parse().unwrap();
        assert_eq!(capability.to_string(), format!("ui:{surface}"));
        assert_eq!(capability.risk(), crate::Risk::Low);
        assert!(!capability.describe().is_empty());
    }
    assert!("ui:frame".parse::<Capability>().is_err());
    assert!(Capability::Ui(UiSurface::Pane).covers(&Capability::Ui(UiSurface::Pane)));
    assert!(!Capability::Ui(UiSurface::Pane).covers(&Capability::Ui(UiSurface::Notify)));
}

#[test]
fn ui_needs_sdk_0_2() {
    let old = with("sdk = \"0.2\"", "sdk = \"0.1\"");
    let error = ModManifest::parse(&old).unwrap_err().to_string();
    assert!(error.contains("sdk = \"0.2\""), "{error}");
}

#[test]
fn settings_only_mod_needs_no_component() {
    let manifest = ModManifest::parse(
        r#"schema = 1
id = "acme.prefs"
version = "1.0.0"
name = "Prefs"
sdk = "0.2"
[[contributes.settings]]
key = "greeting"
label = "Greeting"
type = "string"
default = "hello"
"#,
    )
    .unwrap();
    assert!(manifest.component.is_none());
    let resolved = manifest.ui.resolve_settings(&Default::default());
    assert_eq!(resolved["greeting"], "hello");
}

#[test]
fn panels_need_a_component() {
    let text = with("[server]\ncomponent = \"server/board.wasm\"\n", "");
    assert!(ModManifest::parse(&text).is_err());
}

#[test]
fn rejects_bad_ui_declarations() {
    let cases = [
        ("icon = \"list\"", "icon = \"skull\""),
        ("title = \"Board\"", "title = \"\""),
        ("id = \"main\"", "id = \"Main Panel\""),
        ("command = \"refresh\"", "command = \"nope\""),
        ("keywords = [\"reload\"]", "keywords = [\"\"]"),
        ("type = \"string\"", "type = \"secret\""),
        ("default = 10", "default = \"ten\""),
        ("min = 1\nmax = 50", "min = 60\nmax = 50"),
        ("default = \"new\"", "default = \"middle\""),
        ("matcher = \"Write|Edit\"", "matcher = \"(\""),
        ("\"acme.base\" = \"^0.1\"", "\"acme.board\" = \"^0.1\""),
        ("text = \"Board\"\ntooltip", "text = \"\"\ntooltip"),
    ];
    for (from, to) in cases {
        assert!(
            ModManifest::parse(&with(from, to)).is_err(),
            "accepted {to}"
        );
    }
    let dup = format!("{UI_DEMO}\n[[contributes.panels]]\nid = \"main\"\ntitle = \"Again\"\n");
    assert!(ModManifest::parse(&dup).is_err());
}

#[test]
fn setting_values_are_checked() {
    let manifest = ModManifest::parse(UI_DEMO).unwrap();
    let ui = &manifest.ui;
    let limit = ui.setting("limit").unwrap();
    assert!(limit.check_value(&serde_json::json!(5)).is_ok());
    assert!(limit.check_value(&serde_json::json!(500)).is_err());
    assert!(limit.check_value(&serde_json::json!("5")).is_err());
    let sort = ui.setting("sort").unwrap();
    assert!(sort.check_value(&serde_json::json!("old")).is_ok());
    assert!(sort.check_value(&serde_json::json!("random")).is_err());
    let repo = ui.setting("repo").unwrap();
    assert!(repo.check_value(&serde_json::json!("a/b")).is_ok());
    assert!(
        repo.check_value(&serde_json::json!(
            "x".repeat(super::MAX_SETTING_STRING + 1)
        ))
        .is_err()
    );
    assert!(
        ui.setting("compact")
            .unwrap()
            .check_value(&serde_json::Value::Null)
            .is_ok()
    );

    let stored = std::collections::BTreeMap::from([
        ("limit".to_string(), serde_json::json!(999)),
        ("repo".to_string(), serde_json::json!("acme/api")),
    ]);
    let resolved = ui.resolve_settings(&stored);
    assert_eq!(
        resolved["limit"], 10.0,
        "invalid stored value falls back to default"
    );
    assert_eq!(resolved["repo"], "acme/api");
    assert_eq!(resolved["compact"], false);
    assert_eq!(resolved["sort"], "new");
}
