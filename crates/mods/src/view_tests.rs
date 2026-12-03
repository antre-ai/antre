#![allow(clippy::unwrap_used, clippy::expect_used)]

use {super::*, serde_json::json};

fn parse(value: serde_json::Value) -> Result<Node> {
    parse_view(&value.to_string())
}

#[test]
fn every_node_type_round_trips() {
    let tree = json!({
        "type": "stack",
        "key": "root",
        "children": [
            {"type": "row", "children": [{"type": "badge", "text": "3", "tone": "info"}]},
            {"type": "section", "title": "S", "collapsible": true, "children": [{"type": "divider"}]},
            {"type": "text", "text": "<b>hi</b>", "tone": "danger", "emphasis": "strong"},
            {"type": "markdown", "text": "**md**"},
            {"type": "code", "code": "fn main() {}", "language": "rust"},
            {"type": "progress", "value": 0.5, "label": "half"},
            {"type": "keyValue", "items": [{"label": "a", "value": "b"}]},
            {"type": "list", "items": [{"type": "text", "text": "x"}]},
            {"type": "table", "columns": [{"key": "n", "label": "N"}], "rows": [{"n": "1"}]},
            {"type": "image", "src": "data:image/png;base64,iVBORw0KGgo=", "alt": "dot"},
            {"type": "empty", "text": "nothing"},
            {"type": "button", "label": "Go", "action": "go", "tone": "success"},
            {"type": "form", "submit": {"label": "Save", "action": "save"}, "children": [
                {"type": "textField", "name": "q", "label": "Query", "placeholder": "…", "multiline": true},
                {"type": "toggle", "name": "t", "label": "T", "value": true, "action": "flip"},
                {"type": "select", "name": "s", "label": "S", "value": "a",
                 "options": [{"value": "a", "label": "A"}]}
            ]},
            {"type": "link", "text": "docs", "href": "https://example.org"},
            {"type": "commandLink", "text": "refresh", "command": "refresh"}
        ]
    });
    let node = parse(tree.clone()).unwrap();
    let back = serde_json::to_value(&node).unwrap();
    let again: Node = serde_json::from_value(back).unwrap();
    assert_eq!(node, again);
}

#[test]
fn text_stays_text() {
    let node = parse(json!({"type": "text", "text": "<script>alert(1)</script>"})).unwrap();
    let value = serde_json::to_value(node).unwrap();
    assert_eq!(value["text"], "<script>alert(1)</script>");
}

#[test]
fn unknown_type_becomes_attributed_placeholder() {
    let node = parse(json!({"type": "stack", "children": [{"type": "hologram", "x": 1}]})).unwrap();
    let value = serde_json::to_value(node).unwrap();
    assert_eq!(value["children"][0]["type"], "unsupported");
    assert_eq!(value["children"][0]["original"], "hologram");
}

#[test]
fn unknown_fields_and_styles_are_refused() {
    assert!(parse(json!({"type": "text", "text": "x", "style": "color:red"})).is_err());
    assert!(parse(json!({"type": "text", "text": "x", "className": "consent"})).is_err());
    assert!(parse(json!({"type": "button", "label": "x", "action": "a", "html": "<b>"})).is_err());
}

#[test]
fn missing_type_is_refused() {
    assert!(parse(json!({"text": "x"})).is_err());
    assert!(parse(json!({"type": 3})).is_err());
}

#[test]
fn only_http_links() {
    for href in [
        "javascript:alert(1)",
        "data:text/html,x",
        "file:///etc/passwd",
        "//evil.example",
        " javascript:x",
    ] {
        assert!(
            parse(json!({"type": "link", "text": "x", "href": href})).is_err(),
            "{href}"
        );
    }
    assert!(parse(json!({"type": "link", "text": "x", "href": "HTTPS://example.org"})).is_ok());
    assert!(parse(json!({"type": "link", "text": "x", "href": "https://a.org/\nb"})).is_err());
}

#[test]
fn only_raster_data_images() {
    for src in [
        "https://example.org/x.png",
        "data:image/svg+xml;base64,PHN2Zz4=",
        "data:image/png;base64,<script>",
    ] {
        assert!(
            parse(json!({"type": "image", "src": src, "alt": ""})).is_err(),
            "{src}"
        );
    }
}

#[test]
fn caps_are_enforced() {
    let many: Vec<_> = (0..=MAX_NODES)
        .map(|_| json!({"type": "divider"}))
        .collect();
    assert!(parse(json!({"type": "stack", "children": many})).is_err());

    let mut deep = json!({"type": "divider"});
    for _ in 0..40 {
        deep = json!({"type": "stack", "children": [deep]});
    }
    assert!(parse(deep).is_err());

    let rows: Vec<_> = (0..MAX_NODES).map(|_| json!({"a": "b"})).collect();
    assert!(parse(json!({"type": "table", "columns": [], "rows": rows})).is_err());

    let huge = "x".repeat(MAX_VIEW_BYTES);
    assert!(parse(json!({"type": "text", "text": huge})).is_err());
}

#[test]
fn names_and_values_are_checked() {
    assert!(parse(json!({"type": "button", "label": "x", "action": "has space"})).is_err());
    assert!(parse(json!({"type": "button", "label": "x", "action": ""})).is_err());
    assert!(parse(json!({"type": "progress", "value": 1.5})).is_err());
    assert!(
        parse(
            json!({"type": "select", "name": "s", "label": "S", "value": "z",
                     "options": [{"value": "a", "label": "A"}]})
        )
        .is_err()
    );
}

#[test]
fn reactions_parse_and_are_capped() {
    assert_eq!(parse_reaction("").unwrap(), Reaction::default());
    let reaction = parse_reaction(
        &json!({
            "view": {"type": "text", "text": "done"},
            "effects": [
                {"type": "toast", "text": "Saved", "tone": "success"},
                {"type": "openPanel", "panel": "list"},
                {"type": "refresh"}
            ]
        })
        .to_string(),
    )
    .unwrap();
    assert!(reaction.view.is_some());
    assert_eq!(reaction.effects.len(), 3);

    let effects: Vec<_> = (0..9).map(|_| json!({"type": "refresh"})).collect();
    assert!(parse_reaction(&json!({ "effects": effects }).to_string()).is_err());
    assert!(
        parse_reaction(&json!({"effects": [{"type": "eval", "code": "x"}]}).to_string()).is_err()
    );
    let long = "x".repeat(300);
    assert!(
        parse_reaction(&json!({"effects": [{"type": "toast", "text": long}]}).to_string()).is_err()
    );
    assert!(
        parse_reaction(
            &json!({"view": {"type": "link", "text": "x", "href": "javascript:1"}}).to_string()
        )
        .is_err()
    );
}
