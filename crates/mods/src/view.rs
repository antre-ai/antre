//! Declarative mod UI (spec §6.1): a closed vocabulary of view nodes the app
//! renders with its own components. A mod never sends HTML, CSS or script;
//! text is always shown literally and links are limited to http(s).
//!
//! Views are validated here, in the daemon, before they reach a page, and the
//! page validates the same shape again (`crates/web/ui/src/mods/view-types.ts`).

use serde::{Deserialize, Deserializer, Serialize};

use crate::error::{Error, Result};

/// Largest serialized view accepted from a mod.
pub const MAX_VIEW_BYTES: usize = 512 * 1024;
/// Most nodes in one view.
pub const MAX_NODES: usize = 2000;
const MAX_DEPTH: usize = 32;
const MAX_STRING: usize = 64 * 1024;
const MAX_ACTION: usize = 64;
const MAX_EFFECTS: usize = 8;
const MAX_IMAGE_BYTES: usize = 256 * 1024;

/// Semantic colour; the host maps it onto theme tokens.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tone {
    #[default]
    Neutral,
    Info,
    Success,
    Warning,
    Danger,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Emphasis {
    #[default]
    Normal,
    Strong,
    Muted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KeyValueItem {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TableColumn {
    pub key: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SelectOption {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FormSubmit {
    pub label: String,
    pub action: String,
}

/// One view node. `key` is a stable identity for patches and focus.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum KnownNode {
    Stack {
        #[serde(default)]
        key: Option<String>,
        children: Vec<Node>,
    },
    Row {
        #[serde(default)]
        key: Option<String>,
        children: Vec<Node>,
    },
    Section {
        #[serde(default)]
        key: Option<String>,
        title: String,
        #[serde(default)]
        collapsible: bool,
        children: Vec<Node>,
    },
    Divider {
        #[serde(default)]
        key: Option<String>,
    },
    Text {
        #[serde(default)]
        key: Option<String>,
        text: String,
        #[serde(default)]
        tone: Tone,
        #[serde(default)]
        emphasis: Emphasis,
    },
    Markdown {
        #[serde(default)]
        key: Option<String>,
        text: String,
    },
    Code {
        #[serde(default)]
        key: Option<String>,
        code: String,
        #[serde(default)]
        language: Option<String>,
    },
    Badge {
        #[serde(default)]
        key: Option<String>,
        text: String,
        #[serde(default)]
        tone: Tone,
    },
    Progress {
        #[serde(default)]
        key: Option<String>,
        /// Between 0 and 1.
        value: f64,
        #[serde(default)]
        label: Option<String>,
    },
    KeyValue {
        #[serde(default)]
        key: Option<String>,
        items: Vec<KeyValueItem>,
    },
    List {
        #[serde(default)]
        key: Option<String>,
        items: Vec<Node>,
    },
    Table {
        #[serde(default)]
        key: Option<String>,
        columns: Vec<TableColumn>,
        rows: Vec<std::collections::BTreeMap<String, String>>,
    },
    Image {
        #[serde(default)]
        key: Option<String>,
        /// `data:image/png|jpeg|gif|webp;base64,…` only.
        src: String,
        alt: String,
    },
    Empty {
        #[serde(default)]
        key: Option<String>,
        text: String,
    },
    Button {
        #[serde(default)]
        key: Option<String>,
        label: String,
        action: String,
        #[serde(default)]
        tone: Tone,
    },
    TextField {
        #[serde(default)]
        key: Option<String>,
        name: String,
        label: String,
        #[serde(default)]
        value: String,
        #[serde(default)]
        placeholder: Option<String>,
        #[serde(default)]
        multiline: bool,
    },
    Toggle {
        #[serde(default)]
        key: Option<String>,
        name: String,
        label: String,
        #[serde(default)]
        value: bool,
        /// Sent as an event on change when set.
        #[serde(default)]
        action: Option<String>,
    },
    Select {
        #[serde(default)]
        key: Option<String>,
        name: String,
        label: String,
        options: Vec<SelectOption>,
        #[serde(default)]
        value: Option<String>,
        #[serde(default)]
        action: Option<String>,
    },
    Form {
        #[serde(default)]
        key: Option<String>,
        children: Vec<Node>,
        submit: FormSubmit,
    },
    Link {
        #[serde(default)]
        key: Option<String>,
        text: String,
        href: String,
    },
    CommandLink {
        #[serde(default)]
        key: Option<String>,
        text: String,
        command: String,
    },
}

/// A node, or a placeholder for a node type this host does not know. The
/// placeholder is attributed in the UI instead of silently disappearing.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Node {
    Known(Box<KnownNode>),
    Unsupported(UnsupportedNode),
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UnsupportedNode {
    #[serde(rename = "type")]
    kind: &'static str,
    original: String,
}

const KNOWN_TYPES: &[&str] = &[
    "stack",
    "row",
    "section",
    "divider",
    "text",
    "markdown",
    "code",
    "badge",
    "progress",
    "keyValue",
    "list",
    "table",
    "image",
    "empty",
    "button",
    "textField",
    "toggle",
    "select",
    "form",
    "link",
    "commandLink",
];

impl<'de> Deserialize<'de> for Node {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        let kind = value
            .get("type")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| serde::de::Error::custom("view node without a string `type`"))?;
        if KNOWN_TYPES.contains(&kind) {
            KnownNode::deserialize(value)
                .map(|node| Self::Known(Box::new(node)))
                .map_err(serde::de::Error::custom)
        } else {
            Ok(Self::Unsupported(UnsupportedNode {
                kind: "unsupported",
                original: kind.chars().take(64).collect(),
            }))
        }
    }
}

/// Something an event or command asks the host to do. Every effect is checked
/// against the mod's grant before the page sees it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Effect {
    /// Short notification; needs `ui:notify`.
    Toast {
        text: String,
        #[serde(default)]
        tone: Tone,
    },
    /// Open one of the mod's own panels.
    OpenPanel { panel: String },
    /// Render one of the mod's surfaces again (all of them when `None`).
    Refresh {
        #[serde(default)]
        surface: Option<String>,
    },
}

/// What `ui.on-event` and `commands.run` return.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reaction {
    /// Replaces the surface's view when present.
    #[serde(default)]
    pub view: Option<Node>,
    #[serde(default)]
    pub effects: Vec<Effect>,
}

fn bad(message: impl Into<String>) -> Error {
    Error::View(message.into())
}

fn check_string(field: &str, value: &str) -> Result<()> {
    if value.len() > MAX_STRING {
        return Err(bad(format!("`{field}` is longer than {MAX_STRING} bytes")));
    }
    Ok(())
}

/// Action, field and command names: short identifiers the mod matches on.
pub fn check_name(field: &str, value: &str) -> Result<()> {
    let valid = !value.is_empty()
        && value.len() <= MAX_ACTION
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.' | ':'));
    if valid {
        Ok(())
    } else {
        Err(bad(format!(
            "`{field}` `{value}` must be 1-{MAX_ACTION} characters of [A-Za-z0-9_.:-]"
        )))
    }
}

fn check_href(href: &str) -> Result<()> {
    let lower = href.trim().to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err(bad("links must be http(s) URLs"));
    }
    if href.chars().any(char::is_control) {
        return Err(bad("links must not contain control characters"));
    }
    check_string("href", href)
}

fn check_image(src: &str) -> Result<()> {
    const ALLOWED: &[&str] = &[
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/gif;base64,",
        "data:image/webp;base64,",
    ];
    let Some(prefix) = ALLOWED.iter().find(|prefix| src.starts_with(**prefix)) else {
        return Err(bad(
            "images must be base64 PNG, JPEG, GIF or WebP data URLs",
        ));
    };
    let payload = &src[prefix.len()..];
    if payload.len() > MAX_IMAGE_BYTES {
        return Err(bad("image is larger than 256 KiB"));
    }
    if !payload
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
    {
        return Err(bad("image data is not base64"));
    }
    Ok(())
}

struct Walker {
    nodes: usize,
}

impl Walker {
    fn children(&mut self, children: &[Node], depth: usize) -> Result<()> {
        children
            .iter()
            .try_for_each(|child| self.node(child, depth + 1))
    }

    fn node(&mut self, node: &Node, depth: usize) -> Result<()> {
        self.nodes += 1;
        if self.nodes > MAX_NODES {
            return Err(bad(format!("view has more than {MAX_NODES} nodes")));
        }
        if depth > MAX_DEPTH {
            return Err(bad(format!("view is nested deeper than {MAX_DEPTH}")));
        }
        let Node::Known(known) = node else {
            return Ok(());
        };
        match known.as_ref() {
            KnownNode::Stack { children, .. } | KnownNode::Row { children, .. } => {
                self.children(children, depth)
            },
            KnownNode::Section {
                title, children, ..
            } => {
                check_string("title", title)?;
                self.children(children, depth)
            },
            KnownNode::List { items, .. } => self.children(items, depth),
            KnownNode::Form {
                children, submit, ..
            } => {
                check_string("label", &submit.label)?;
                check_name("action", &submit.action)?;
                self.children(children, depth)
            },
            KnownNode::Divider { .. } => Ok(()),
            KnownNode::Text { text, .. }
            | KnownNode::Markdown { text, .. }
            | KnownNode::Badge { text, .. }
            | KnownNode::Empty { text, .. } => check_string("text", text),
            KnownNode::Code { code, language, .. } => {
                check_string("code", code)?;
                language
                    .as_deref()
                    .map_or(Ok(()), |language| check_name("language", language))
            },
            KnownNode::Progress { value, label, .. } => {
                if !(0.0..=1.0).contains(value) {
                    return Err(bad("progress value must be between 0 and 1"));
                }
                label
                    .as_deref()
                    .map_or(Ok(()), |label| check_string("label", label))
            },
            KnownNode::KeyValue { items, .. } => items.iter().try_for_each(|item| {
                check_string("label", &item.label)?;
                check_string("value", &item.value)
            }),
            KnownNode::Table { columns, rows, .. } => {
                for column in columns {
                    check_name("column key", &column.key)?;
                    check_string("label", &column.label)?;
                }
                self.nodes += rows.len();
                if self.nodes > MAX_NODES {
                    return Err(bad(format!("view has more than {MAX_NODES} nodes")));
                }
                rows.iter()
                    .flat_map(|row| row.values())
                    .try_for_each(|cell| check_string("cell", cell))
            },
            KnownNode::Image { src, alt, .. } => {
                check_image(src)?;
                check_string("alt", alt)
            },
            KnownNode::Button { label, action, .. } => {
                check_string("label", label)?;
                check_name("action", action)
            },
            KnownNode::TextField {
                name,
                label,
                value,
                placeholder,
                ..
            } => {
                check_name("name", name)?;
                check_string("label", label)?;
                check_string("value", value)?;
                placeholder
                    .as_deref()
                    .map_or(Ok(()), |text| check_string("placeholder", text))
            },
            KnownNode::Toggle {
                name,
                label,
                action,
                ..
            } => {
                check_name("name", name)?;
                check_string("label", label)?;
                action
                    .as_deref()
                    .map_or(Ok(()), |action| check_name("action", action))
            },
            KnownNode::Select {
                name,
                label,
                options,
                value,
                action,
                ..
            } => {
                check_name("name", name)?;
                check_string("label", label)?;
                for option in options {
                    check_string("option", &option.value)?;
                    check_string("option", &option.label)?;
                }
                if let Some(value) = value
                    && !options.iter().any(|option| &option.value == value)
                {
                    return Err(bad(format!("select `{name}` value is not an option")));
                }
                action
                    .as_deref()
                    .map_or(Ok(()), |action| check_name("action", action))
            },
            KnownNode::Link { text, href, .. } => {
                check_string("text", text)?;
                check_href(href)
            },
            KnownNode::CommandLink { text, command, .. } => {
                check_string("text", text)?;
                check_name("command", command)
            },
        }
    }
}

/// Validate a parsed view tree against the caps.
pub fn validate(node: &Node) -> Result<()> {
    Walker { nodes: 0 }.node(node, 0)
}

/// Parse and validate a view returned by a mod.
pub fn parse_view(json: &str) -> Result<Node> {
    if json.len() > MAX_VIEW_BYTES {
        return Err(bad(format!(
            "view of {} bytes exceeds {MAX_VIEW_BYTES}",
            json.len()
        )));
    }
    let node: Node =
        serde_json::from_str(json).map_err(|error| bad(format!("invalid view: {error}")))?;
    validate(&node)?;
    Ok(node)
}

/// Parse and validate a reaction (`ui.on-event`, `commands.run`). An empty
/// string means "nothing to do".
pub fn parse_reaction(json: &str) -> Result<Reaction> {
    if json.trim().is_empty() {
        return Ok(Reaction::default());
    }
    if json.len() > MAX_VIEW_BYTES {
        return Err(bad(format!(
            "reaction of {} bytes exceeds {MAX_VIEW_BYTES}",
            json.len()
        )));
    }
    let reaction: Reaction =
        serde_json::from_str(json).map_err(|error| bad(format!("invalid reaction: {error}")))?;
    if let Some(view) = &reaction.view {
        validate(view)?;
    }
    if reaction.effects.len() > MAX_EFFECTS {
        return Err(bad(format!("more than {MAX_EFFECTS} effects")));
    }
    for effect in &reaction.effects {
        match effect {
            Effect::Toast { text, .. } => {
                if text.chars().count() > 280 {
                    return Err(bad("toast text is longer than 280 characters"));
                }
            },
            Effect::OpenPanel { panel } => check_name("panel", panel)?,
            Effect::Refresh { surface } => {
                if let Some(surface) = surface {
                    check_name("surface", surface)?;
                }
            },
        }
    }
    Ok(reaction)
}

#[cfg(test)]
#[path = "view_tests.rs"]
mod tests;
