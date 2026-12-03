//! UI contributions declared in the manifest (`sdk = "0.2"`): panels, status
//! items, palette commands and settings fields. They are data, visible before
//! any mod code runs; panels and dynamic status items get their content from
//! the component's `ui.render` export as [`crate::view`] trees.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::{
    error::{Error, Result},
    id::LocalId,
};

const MAX_PANELS: usize = 8;
const MAX_STATUS: usize = 8;
const MAX_COMMANDS: usize = 32;
const MAX_SETTINGS: usize = 32;
const MAX_LABEL: usize = 80;
const MAX_HELP: usize = 400;
const MAX_KEYWORDS: usize = 8;
const MAX_OPTIONS: usize = 64;
/// Longest string value a person may store in a mod setting.
pub const MAX_SETTING_STRING: usize = 4096;

/// Icons a panel may use, mapped onto the app's own icon set. A closed list,
/// so a mod cannot point the page at an arbitrary class or asset.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PanelIcon {
    #[default]
    Puzzle,
    Activity,
    Book,
    Box,
    Branch,
    Chat,
    Clock,
    File,
    Folder,
    Globe,
    Graph,
    Layers,
    List,
    Server,
    Shield,
    Spark,
    Star,
    Terminal,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RawPanel {
    id: String,
    title: String,
    #[serde(default)]
    icon: PanelIcon,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RawStatus {
    id: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    tooltip: Option<String>,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    dynamic: bool,
    #[serde(default)]
    priority: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RawCommand {
    id: String,
    title: String,
    #[serde(default)]
    keywords: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SettingOption {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RawSetting {
    key: String,
    label: String,
    #[serde(rename = "type")]
    kind: RawSettingKind,
    #[serde(default)]
    description: String,
    #[serde(default)]
    default: Option<toml::Value>,
    #[serde(default)]
    placeholder: Option<String>,
    #[serde(default)]
    multiline: bool,
    #[serde(default)]
    min: Option<f64>,
    #[serde(default)]
    max: Option<f64>,
    #[serde(default)]
    options: Vec<SettingOption>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum RawSettingKind {
    String,
    Number,
    Boolean,
    Select,
}

#[derive(Debug, Default, Deserialize)]
pub(crate) struct RawUi {
    #[serde(default)]
    pub panels: Vec<RawPanel>,
    #[serde(default)]
    pub status: Vec<RawStatus>,
    #[serde(default)]
    pub commands: Vec<RawCommand>,
    #[serde(default)]
    pub settings: Vec<RawSetting>,
}

/// A side panel; its content is the view rendered for surface `panel.<id>`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PanelDecl {
    pub id: LocalId,
    pub title: String,
    pub icon: PanelIcon,
}

/// A status strip item: static text, or the view rendered for `status.<id>`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StatusDecl {
    pub id: LocalId,
    pub text: String,
    pub tooltip: Option<String>,
    /// Palette command of the same mod run on click.
    pub command: Option<LocalId>,
    pub dynamic: bool,
    pub priority: i32,
}

/// A command palette entry, run through the component's `commands.run`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CommandDecl {
    pub id: LocalId,
    pub title: String,
    pub keywords: Vec<String>,
}

/// What kind of value a setting holds, with its constraints and default.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SettingKind {
    String {
        default: String,
        placeholder: Option<String>,
        multiline: bool,
    },
    Number {
        default: Option<f64>,
        min: Option<f64>,
        max: Option<f64>,
    },
    Boolean {
        default: bool,
    },
    Select {
        default: Option<String>,
        options: Vec<SettingOption>,
    },
}

/// A field on the mod's settings page. Values are typed by a person and read
/// by the mod with `host.setting-get`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SettingDecl {
    pub key: LocalId,
    pub label: String,
    pub description: String,
    #[serde(flatten)]
    pub kind: SettingKind,
}

/// All UI contributions of a mod.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct UiDecls {
    pub panels: Vec<PanelDecl>,
    pub status: Vec<StatusDecl>,
    pub commands: Vec<CommandDecl>,
    pub settings: Vec<SettingDecl>,
}

fn invalid(message: impl Into<String>) -> Error {
    Error::Manifest(message.into())
}

fn check_label(field: &str, value: &str, max: usize, required: bool) -> Result<()> {
    if required && value.trim().is_empty() {
        return Err(invalid(format!("`{field}` must not be empty")));
    }
    if value.chars().count() > max {
        return Err(invalid(format!(
            "`{field}` is longer than {max} characters"
        )));
    }
    if value.chars().any(char::is_control) {
        return Err(invalid(format!("`{field}` contains control characters")));
    }
    Ok(())
}

fn unique<T>(items: &[T], key: impl Fn(&T) -> &LocalId, what: &str) -> Result<()> {
    let mut seen = std::collections::BTreeSet::new();
    for item in items {
        if !seen.insert(key(item)) {
            return Err(invalid(format!("duplicate {what} `{}`", key(item))));
        }
    }
    Ok(())
}

fn finite(field: &str, value: Option<f64>) -> Result<Option<f64>> {
    match value {
        Some(number) if !number.is_finite() => {
            Err(invalid(format!("`{field}` must be a finite number")))
        },
        other => Ok(other),
    }
}

impl SettingDecl {
    fn from_raw(raw: RawSetting) -> Result<Self> {
        let key = LocalId::parse(&raw.key)?;
        check_label("setting label", &raw.label, MAX_LABEL, true)?;
        check_label("setting description", &raw.description, MAX_HELP, false)?;
        let wrong_default = || invalid(format!("setting `{key}`: default has the wrong type"));
        let kind = match raw.kind {
            RawSettingKind::String => {
                let default = match raw.default {
                    None => String::new(),
                    Some(toml::Value::String(text)) => text,
                    Some(_) => return Err(wrong_default()),
                };
                if default.len() > MAX_SETTING_STRING {
                    return Err(invalid(format!("setting `{key}`: default is too long")));
                }
                if let Some(placeholder) = &raw.placeholder {
                    check_label("placeholder", placeholder, MAX_LABEL, false)?;
                }
                SettingKind::String {
                    default,
                    placeholder: raw.placeholder,
                    multiline: raw.multiline,
                }
            },
            RawSettingKind::Number => {
                let default = match raw.default {
                    None => None,
                    Some(toml::Value::Integer(number)) => Some(number as f64),
                    Some(toml::Value::Float(number)) => Some(number),
                    Some(_) => return Err(wrong_default()),
                };
                let (min, max) = (finite("min", raw.min)?, finite("max", raw.max)?);
                let default = finite("default", default)?;
                if let (Some(min), Some(max)) = (min, max)
                    && min > max
                {
                    return Err(invalid(format!("setting `{key}`: min is above max")));
                }
                SettingKind::Number { default, min, max }
            },
            RawSettingKind::Boolean => SettingKind::Boolean {
                default: match raw.default {
                    None => false,
                    Some(toml::Value::Boolean(value)) => value,
                    Some(_) => return Err(wrong_default()),
                },
            },
            RawSettingKind::Select => {
                if raw.options.is_empty() || raw.options.len() > MAX_OPTIONS {
                    return Err(invalid(format!(
                        "setting `{key}` needs 1-{MAX_OPTIONS} options"
                    )));
                }
                for option in &raw.options {
                    check_label("option value", &option.value, MAX_LABEL, true)?;
                    check_label("option label", &option.label, MAX_LABEL, true)?;
                }
                let default = match raw.default {
                    None => None,
                    Some(toml::Value::String(text)) => Some(text),
                    Some(_) => return Err(wrong_default()),
                };
                if let Some(default) = &default
                    && !raw.options.iter().any(|option| &option.value == default)
                {
                    return Err(invalid(format!(
                        "setting `{key}`: default is not one of the options"
                    )));
                }
                SettingKind::Select {
                    default,
                    options: raw.options,
                }
            },
        };
        Ok(Self {
            key,
            label: raw.label,
            description: raw.description,
            kind,
        })
    }

    /// The value used when the person has not set one.
    #[must_use]
    pub fn default_value(&self) -> serde_json::Value {
        match &self.kind {
            SettingKind::String { default, .. } => default.clone().into(),
            SettingKind::Number { default, .. } => default
                .and_then(serde_json::Number::from_f64)
                .map_or(serde_json::Value::Null, serde_json::Value::Number),
            SettingKind::Boolean { default } => (*default).into(),
            SettingKind::Select { default, .. } => default
                .clone()
                .map_or(serde_json::Value::Null, serde_json::Value::String),
        }
    }

    /// Check a value a person submitted against the declared type.
    pub fn check_value(&self, value: &serde_json::Value) -> Result<()> {
        let wrong = |why: &str| Error::Denied(format!("setting `{}`: {why}", self.key));
        match (&self.kind, value) {
            (_, serde_json::Value::Null) => Ok(()),
            (SettingKind::String { .. }, serde_json::Value::String(text)) => {
                if text.len() > MAX_SETTING_STRING {
                    return Err(wrong("value is too long"));
                }
                Ok(())
            },
            (SettingKind::Number { min, max, .. }, serde_json::Value::Number(number)) => {
                let number = number.as_f64().ok_or_else(|| wrong("not a number"))?;
                if min.is_some_and(|min| number < min) || max.is_some_and(|max| number > max) {
                    return Err(wrong("value is out of range"));
                }
                Ok(())
            },
            (SettingKind::Boolean { .. }, serde_json::Value::Bool(_)) => Ok(()),
            (SettingKind::Select { options, .. }, serde_json::Value::String(text)) => {
                if options.iter().any(|option| &option.value == text) {
                    Ok(())
                } else {
                    Err(wrong("value is not one of the options"))
                }
            },
            _ => Err(wrong("value has the wrong type")),
        }
    }
}

impl UiDecls {
    pub(crate) fn from_raw(raw: RawUi) -> Result<Self> {
        if raw.panels.len() > MAX_PANELS {
            return Err(invalid(format!("more than {MAX_PANELS} panels")));
        }
        if raw.status.len() > MAX_STATUS {
            return Err(invalid(format!("more than {MAX_STATUS} status items")));
        }
        if raw.commands.len() > MAX_COMMANDS {
            return Err(invalid(format!("more than {MAX_COMMANDS} commands")));
        }
        if raw.settings.len() > MAX_SETTINGS {
            return Err(invalid(format!("more than {MAX_SETTINGS} settings")));
        }
        let panels = raw
            .panels
            .into_iter()
            .map(|panel| {
                check_label("panel title", &panel.title, MAX_LABEL, true)?;
                Ok(PanelDecl {
                    id: LocalId::parse(&panel.id)?,
                    title: panel.title,
                    icon: panel.icon,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        unique(&panels, |panel| &panel.id, "panel")?;

        let commands = raw
            .commands
            .into_iter()
            .map(|command| {
                check_label("command title", &command.title, MAX_LABEL, true)?;
                if command.keywords.len() > MAX_KEYWORDS {
                    return Err(invalid(format!("more than {MAX_KEYWORDS} keywords")));
                }
                for keyword in &command.keywords {
                    check_label("keyword", keyword, 40, true)?;
                }
                Ok(CommandDecl {
                    id: LocalId::parse(&command.id)?,
                    title: command.title,
                    keywords: command.keywords,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        unique(&commands, |command| &command.id, "command")?;

        let status = raw
            .status
            .into_iter()
            .map(|item| {
                let id = LocalId::parse(&item.id)?;
                check_label("status text", &item.text, MAX_LABEL, !item.dynamic)?;
                if let Some(tooltip) = &item.tooltip {
                    check_label("status tooltip", tooltip, MAX_HELP, false)?;
                }
                let command = item.command.as_deref().map(LocalId::parse).transpose()?;
                if let Some(command) = &command
                    && !commands.iter().any(|declared| &declared.id == command)
                {
                    return Err(invalid(format!(
                        "status item `{id}` runs undeclared command `{command}`"
                    )));
                }
                Ok(StatusDecl {
                    id,
                    text: item.text,
                    tooltip: item.tooltip,
                    command,
                    dynamic: item.dynamic,
                    priority: item.priority.clamp(-1000, 1000),
                })
            })
            .collect::<Result<Vec<_>>>()?;
        unique(&status, |item| &item.id, "status item")?;

        let settings = raw
            .settings
            .into_iter()
            .map(SettingDecl::from_raw)
            .collect::<Result<Vec<_>>>()?;
        unique(&settings, |setting| &setting.key, "setting")?;

        Ok(Self {
            panels,
            status,
            commands,
            settings,
        })
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.panels.is_empty()
            && self.status.is_empty()
            && self.commands.is_empty()
            && self.settings.is_empty()
    }

    /// Whether some contribution runs mod code (and so needs a component).
    #[must_use]
    pub fn needs_component(&self) -> bool {
        !self.panels.is_empty()
            || !self.commands.is_empty()
            || self.status.iter().any(|item| item.dynamic)
    }

    #[must_use]
    pub fn setting(&self, key: &str) -> Option<&SettingDecl> {
        self.settings
            .iter()
            .find(|setting| setting.key.as_str() == key)
    }

    /// Settings with defaults applied, for the settings page and the mod.
    #[must_use]
    pub fn resolve_settings(
        &self,
        stored: &BTreeMap<String, serde_json::Value>,
    ) -> BTreeMap<String, serde_json::Value> {
        self.settings
            .iter()
            .map(|setting| {
                let value = stored
                    .get(setting.key.as_str())
                    .filter(|value| !value.is_null() && setting.check_value(value).is_ok())
                    .cloned()
                    .unwrap_or_else(|| setting.default_value());
                (setting.key.to_string(), value)
            })
            .collect()
    }
}

#[cfg(test)]
#[path = "ui_tests.rs"]
mod tests;
