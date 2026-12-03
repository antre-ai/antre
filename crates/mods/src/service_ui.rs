//! App-drawn mod UI: the contributions the page draws, rendering surfaces,
//! routing events and commands to the owning mod, and the settings page.
//!
//! Every call names its mod and surface; the service checks that the surface
//! is one the manifest declared and that the effective grant covers it, then
//! validates what the component returns and drops effects the grant does not
//! allow. The page never receives anything but validated view data.

use std::collections::BTreeMap;

use {
    serde::{Deserialize, Serialize},
    tracing::{debug, warn},
};

use {
    super::{LoadedMod, ModService, lock},
    crate::{
        capability::{Capability, CapabilitySet, UiSurface},
        error::{Error, Result},
        id::ModId,
        manifest::ModManifest,
        state::write_atomic,
        ui::{CommandDecl, PanelDecl, SettingDecl, StatusDecl},
        view::{self, Effect, Node, Reaction},
    },
};

const MAX_EVENT_BYTES: usize = 64 * 1024;

/// UI contributions of one running mod, filtered by its grant.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModUi {
    pub id: ModId,
    pub name: String,
    pub panels: Vec<PanelDecl>,
    pub status: Vec<StatusDecl>,
    pub commands: Vec<CommandDecl>,
    pub has_settings: bool,
}

/// A user event on a mounted surface.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UiEvent {
    pub action: String,
    #[serde(default)]
    pub value: Option<serde_json::Value>,
    #[serde(default)]
    pub form: Option<BTreeMap<String, serde_json::Value>>,
}

/// The settings page of a mod: declared fields and current values.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    pub id: ModId,
    pub fields: Vec<SettingDecl>,
    pub values: BTreeMap<String, serde_json::Value>,
}

/// A surface a mod may draw: `panel.<id>` or `status.<id>`.
#[derive(Clone, Copy)]
enum Surface {
    Panel,
    Status,
}

fn find_surface(manifest: &ModManifest, surface: &str) -> Option<Surface> {
    if let Some(local) = surface.strip_prefix("panel.") {
        return manifest
            .ui
            .panels
            .iter()
            .any(|panel| panel.id.as_str() == local)
            .then_some(Surface::Panel);
    }
    let local = surface.strip_prefix("status.")?;
    manifest
        .ui
        .status
        .iter()
        .any(|item| item.id.as_str() == local && item.dynamic)
        .then_some(Surface::Status)
}

fn has(effective: &CapabilitySet, surface: UiSurface) -> bool {
    effective.allows(&Capability::Ui(surface))
}

/// Contributions left out because their surface capability was refused.
pub(super) fn skipped_surfaces(manifest: &ModManifest, effective: &CapabilitySet) -> Vec<String> {
    let ui = &manifest.ui;
    [
        (
            !ui.panels.is_empty(),
            UiSurface::Pane,
            "panels need `ui:pane`",
        ),
        (
            !ui.status.is_empty(),
            UiSurface::Status,
            "status items need `ui:status`",
        ),
        (
            !ui.commands.is_empty(),
            UiSurface::Palette,
            "commands need `ui:palette`",
        ),
        (
            !ui.settings.is_empty(),
            UiSurface::Settings,
            "settings need `ui:settings`",
        ),
        (
            manifest.notify,
            UiSurface::Notify,
            "toasts need `ui:notify`",
        ),
    ]
    .into_iter()
    .filter(|(present, surface, _)| *present && !has(effective, *surface))
    .map(|(_, _, reason)| reason.to_string())
    .collect()
}

fn mod_failed(id: &ModId, message: String) -> Error {
    Error::ModFailed {
        mod_id: id.clone(),
        message: message.chars().take(1000).collect(),
    }
}

impl ModService {
    /// UI contributions of every running mod, for the page to draw.
    #[must_use]
    pub fn ui_contributions(&self) -> Vec<ModUi> {
        lock(&self.loaded)
            .iter()
            .filter_map(|(id, loaded)| {
                let ui = &loaded.manifest.ui;
                let effective = &loaded.effective;
                let entry = ModUi {
                    id: id.clone(),
                    name: loaded.manifest.name.clone(),
                    panels: if has(effective, UiSurface::Pane) {
                        ui.panels.clone()
                    } else {
                        Vec::new()
                    },
                    status: if has(effective, UiSurface::Status) {
                        ui.status.clone()
                    } else {
                        Vec::new()
                    },
                    commands: if has(effective, UiSurface::Palette) {
                        ui.commands.clone()
                    } else {
                        Vec::new()
                    },
                    has_settings: !ui.settings.is_empty() && has(effective, UiSurface::Settings),
                };
                let empty = entry.panels.is_empty()
                    && entry.status.is_empty()
                    && entry.commands.is_empty()
                    && !entry.has_settings;
                (!empty).then_some(entry)
            })
            .collect()
    }

    fn with_loaded<T>(&self, id: &ModId, work: impl FnOnce(&LoadedMod) -> Result<T>) -> Result<T> {
        let loaded = lock(&self.loaded);
        let entry = loaded
            .get(id)
            .ok_or_else(|| Error::Denied(format!("mod `{id}` is not running")))?;
        work(entry)
    }

    /// Check that `surface` is declared and granted; return the component.
    fn surface_component(
        &self,
        id: &ModId,
        surface: &str,
    ) -> Result<(
        std::sync::Arc<crate::host::ModComponent>,
        ModManifest,
        CapabilitySet,
    )> {
        self.with_loaded(id, |loaded| {
            let needed = match find_surface(&loaded.manifest, surface) {
                Some(Surface::Panel) => UiSurface::Pane,
                Some(Surface::Status) => UiSurface::Status,
                None => {
                    return Err(Error::Denied(format!(
                        "`{surface}` is not a surface of `{id}`"
                    )));
                },
            };
            if !has(&loaded.effective, needed) {
                return Err(Error::Denied(format!(
                    "`{surface}` needs `{}`",
                    Capability::Ui(needed)
                )));
            }
            let component = loaded
                .component
                .clone()
                .ok_or_else(|| Error::Denied(format!("`{id}` has no component")))?;
            Ok((component, loaded.manifest.clone(), loaded.effective.clone()))
        })
    }

    /// Render a surface. Blocking: run it on a blocking thread.
    #[tracing::instrument(skip(self))]
    pub fn render(&self, id: &ModId, surface: &str) -> Result<Node> {
        let (component, ..) = self.surface_component(id, surface)?;
        // A surface's context carries nothing beyond the mod's own state.
        match component.render(surface, "{}")? {
            Ok(json) => view::parse_view(&json),
            Err(message) => Err(mod_failed(id, message)),
        }
    }

    /// Route a user event to the surface's mod. Blocking.
    #[tracing::instrument(skip(self, event), fields(action = %event.action))]
    pub fn ui_event(&self, id: &ModId, surface: &str, event: &UiEvent) -> Result<Reaction> {
        view::check_name("action", &event.action)?;
        let json = serde_json::to_string(event)?;
        if json.len() > MAX_EVENT_BYTES {
            return Err(Error::View("event is larger than 64 KiB".into()));
        }
        let (component, manifest, effective) = self.surface_component(id, surface)?;
        match component.on_event(surface, &json)? {
            Ok(text) => Ok(gate(
                id,
                &manifest,
                &effective,
                view::parse_reaction(&text)?,
            )),
            Err(message) => Err(mod_failed(id, message)),
        }
    }

    /// Run a palette command. Blocking.
    #[tracing::instrument(skip(self))]
    pub fn run_command(&self, id: &ModId, command: &str) -> Result<Reaction> {
        let (component, manifest, effective) = self.with_loaded(id, |loaded| {
            if !loaded
                .manifest
                .ui
                .commands
                .iter()
                .any(|declared| declared.id.as_str() == command)
            {
                return Err(Error::Denied(format!(
                    "`{command}` is not a command of `{id}`"
                )));
            }
            if !has(&loaded.effective, UiSurface::Palette) {
                return Err(Error::Denied("commands need `ui:palette`".into()));
            }
            let component = loaded
                .component
                .clone()
                .ok_or_else(|| Error::Denied(format!("`{id}` has no component")))?;
            Ok((component, loaded.manifest.clone(), loaded.effective.clone()))
        })?;
        match component.run_command(command, "{}")? {
            Ok(text) => Ok(gate(
                id,
                &manifest,
                &effective,
                view::parse_reaction(&text)?,
            )),
            Err(message) => Err(mod_failed(id, message)),
        }
    }

    pub(super) fn stored_settings(&self, id: &ModId) -> BTreeMap<String, serde_json::Value> {
        std::fs::read_to_string(self.settings_path(id))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    fn settings_manifest(&self, id: &ModId) -> Result<ModManifest> {
        let content_hash = lock(&self.state)
            .mods
            .get(id)
            .map(|installed| installed.content_hash.clone())
            .ok_or_else(|| Error::NotInstalled(id.clone()))?;
        self.read_manifest(&content_hash)
    }

    /// The settings page of an installed mod.
    pub fn settings_view(&self, id: &ModId) -> Result<SettingsView> {
        let manifest = self.settings_manifest(id)?;
        Ok(SettingsView {
            id: id.clone(),
            values: manifest.ui.resolve_settings(&self.stored_settings(id)),
            fields: manifest.ui.settings,
        })
    }

    /// Store values a person typed on the settings page. Unknown keys and
    /// values of the wrong type are refused; `null` resets to the default.
    pub fn set_settings(
        &self,
        id: &ModId,
        values: BTreeMap<String, serde_json::Value>,
    ) -> Result<SettingsView> {
        let manifest = self.settings_manifest(id)?;
        let mut stored = self.stored_settings(id);
        for (key, value) in values {
            let decl = manifest
                .ui
                .setting(&key)
                .ok_or_else(|| Error::Denied(format!("`{key}` is not a setting of `{id}`")))?;
            decl.check_value(&value)?;
            if value.is_null() {
                stored.remove(&key);
            } else {
                stored.insert(key, value);
            }
        }
        write_atomic(
            &self.settings_path(id),
            &serde_json::to_vec_pretty(&stored)?,
        )?;
        if let Some(loaded) = lock(&self.loaded).get(id) {
            loaded.settings.replace(stored);
        }
        debug!(mod_id = %id, "mod settings saved");
        self.settings_view(id)
    }
}

/// Drop effects the grant does not allow or that reach outside the mod.
fn gate(
    id: &ModId,
    manifest: &ModManifest,
    effective: &CapabilitySet,
    mut reaction: Reaction,
) -> Reaction {
    reaction.effects.retain(|effect| {
        let allowed = match effect {
            Effect::Toast { .. } => has(effective, UiSurface::Notify),
            Effect::OpenPanel { panel } => {
                has(effective, UiSurface::Pane)
                    && manifest
                        .ui
                        .panels
                        .iter()
                        .any(|declared| declared.id.as_str() == panel)
            },
            Effect::Refresh { surface } => surface
                .as_deref()
                .is_none_or(|surface| find_surface(manifest, surface).is_some()),
        };
        if !allowed {
            warn!(mod_id = %id, ?effect, "mod effect dropped: not granted");
        }
        allowed
    });
    reaction
}

#[cfg(test)]
#[path = "service_ui_tests.rs"]
mod tests;
