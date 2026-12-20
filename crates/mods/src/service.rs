//! The mods runtime: install, consent, enable/disable, and loading enabled
//! mods into the contribution registry.
//!
//! All methods do blocking file and wasmtime work; call them from a blocking
//! thread (`tokio::task::spawn_blocking`).

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};

use {
    antre_agents::tool_registry::ToolRegistry,
    antre_common::hooks::HookHandler,
    serde::Serialize,
    time::OffsetDateTime,
    tracing::{info, warn},
};

use crate::{
    adapters::{ModHook, ModTool, SharedHook, SharedTool},
    capability::{Capability, CapabilitySet, ConsentHash, Risk},
    deps::{self, InstalledNode, Unmet},
    error::{Error, Result},
    failure::{Failure, StopReason, StoppedBy},
    grant::{ConsentState, Grant, GrantOrigin, InstallMode},
    hook_pins::{self, HookAdmission},
    host::{ComponentConfig, Export, HostLimits, KvStore, ModComponent, ModEngine},
    host_v2::ModSettings,
    id::{ContributionId, LocalId, ModId, Owner},
    manifest::{MANIFEST_FILE, ModManifest, SdkVersion},
    metrics_support,
    package::{PackageLimits, stage_from_dir},
    registry::{Contribution, ContributionInfo, ContributionRegistry, Registration},
    skipped::SkippedPart,
    state::{InstalledMod, ModSource, ModsState, PendingUpdate, Provenance, StateFile},
};

/// Runtime settings, built from `[mods]` in the config.
#[derive(Debug, Clone)]
pub struct ModsSettings {
    /// Root directory (`<data_dir>/mods`).
    pub dir: PathBuf,
    pub limits: HostLimits,
    pub package_limits: PackageLimits,
    /// Pin filesystem shell hooks by content (see [`hook_pins`]).
    pub pin_shell_hooks: bool,
}

impl ModsSettings {
    #[must_use]
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            limits: HostLimits::default(),
            package_limits: PackageLimits::default(),
            pin_shell_hooks: true,
        }
    }
}

/// One capability as shown to a person deciding on consent.
#[derive(Debug, Clone, Serialize)]
pub struct CapabilityView {
    pub capability: String,
    pub risk: Risk,
    pub description: String,
}

fn view(capabilities: &CapabilitySet) -> Vec<CapabilityView> {
    capabilities
        .iter()
        .map(|capability| CapabilityView {
            capability: capability.to_string(),
            risk: capability.risk(),
            description: capability.describe(),
        })
        .collect()
}

/// A dependency and whether it is satisfied.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyView {
    pub id: ModId,
    pub requirement: String,
    pub problem: Option<Unmet>,
}

/// What the manifest asks the app to draw.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiSummary {
    pub panels: usize,
    pub status: usize,
    pub commands: usize,
    pub settings: usize,
}

/// Trust tier shown at install and on the Mods page (spec §10.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TrustTier {
    Verified,
    Registry,
    Local,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingUpdateView {
    pub signer_changed: bool,
    pub version: String,
    pub consent_hash: ConsentHash,
    pub capabilities: Vec<CapabilityView>,
    pub missing: Vec<CapabilityView>,
}

/// API view of an installed mod.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModInfo {
    pub id: ModId,
    pub version: String,
    pub name: String,
    pub description: String,
    pub enabled: bool,
    pub loaded: bool,
    pub source: ModSource,
    pub trust: TrustTier,
    pub signature: Option<crate::distribution::verify::SignatureRecord>,
    pub content_hash: String,
    pub sdk: Option<SdkVersion>,
    pub capabilities: Vec<CapabilityView>,
    /// Capabilities refused in a partial grant.
    pub denied: Vec<CapabilityView>,
    pub consent: ConsentState,
    pub granted_by: Option<GrantOrigin>,
    pub pending_update: Option<PendingUpdateView>,
    pub contributions: Vec<String>,
    pub tools: Vec<String>,
    pub ui: UiSummary,
    pub dependencies: Vec<DependencyView>,
    /// Contributions left out because a capability they need was refused.
    pub skipped: Vec<String>,
    /// The same parts as codes.
    pub skipped_parts: Vec<SkippedPart>,
    pub error: Option<String>,
    /// When `error` only says that a mod it depends on went away.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stopped_by: Option<StoppedBy>,
    /// What a mod built from a Claude Code plugin contributes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub claude_plugin: Option<crate::claude_plugin::ClaudePlugin>,
}

/// What an install did.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum InstallOutcome {
    /// New mod, installed disabled until consent and enable.
    Installed { id: ModId, consent: ConsentState },
    /// Same content already installed.
    Unchanged { id: ModId },
    /// Update applied: it fits within the existing grant.
    Updated { id: ModId, version: String },
    /// Update staged: it widens capabilities and waits for consent while the
    /// current version keeps running.
    UpdatePending { id: ModId, consent: ConsentState },
}

struct LoadedMod {
    _registrations: Vec<Registration>,
    manifest: ModManifest,
    effective: CapabilitySet,
    component: Option<Arc<ModComponent>>,
    settings: Arc<ModSettings>,
    skipped: Vec<SkippedPart>,
}

/// The mods runtime.
pub struct ModService {
    settings: ModsSettings,
    state_file: StateFile,
    state: Mutex<ModsState>,
    engine: Arc<ModEngine>,
    registry: ContributionRegistry,
    loaded: Mutex<BTreeMap<ModId, LoadedMod>>,
    errors: Mutex<BTreeMap<ModId, Failure>>,
    core: Mutex<Vec<Registration>>,
    synced_tools: Mutex<BTreeSet<String>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

impl ModService {
    /// Open the runtime and load every enabled, granted mod.
    pub fn open(settings: ModsSettings) -> Result<Arc<Self>> {
        fs::create_dir_all(settings.dir.join("store"))?;
        let state_file = StateFile::new(settings.dir.join("state.json"));
        let state = state_file.load()?;
        let engine = ModEngine::new(settings.limits.clone())?;
        let service = Arc::new(Self {
            settings,
            state_file,
            state: Mutex::new(state),
            engine,
            registry: ContributionRegistry::new(),
            loaded: Mutex::new(BTreeMap::new()),
            errors: Mutex::new(BTreeMap::new()),
            core: Mutex::new(Vec::new()),
            synced_tools: Mutex::new(BTreeSet::new()),
        });
        service.load_all_enabled();
        Ok(service)
    }

    #[must_use]
    pub fn registry(&self) -> &ContributionRegistry {
        &self.registry
    }

    fn store_dir(&self, content_hash: &str) -> PathBuf {
        self.settings.dir.join("store").join(content_hash)
    }

    fn kv_path(&self, id: &ModId) -> PathBuf {
        self.settings.dir.join("kv").join(format!("{id}.json"))
    }

    fn settings_path(&self, id: &ModId) -> PathBuf {
        self.settings
            .dir
            .join("settings")
            .join(format!("{id}.json"))
    }

    /// Dependency view of every installed mod whose manifest reads.
    fn dependency_nodes(&self, state: &ModsState) -> BTreeMap<ModId, InstalledNode> {
        state
            .mods
            .iter()
            .map(|(id, installed)| {
                let dependencies = self
                    .read_manifest(&installed.content_hash)
                    .map(|manifest| manifest.dependencies)
                    .unwrap_or_default();
                (id.clone(), InstalledNode {
                    version: installed.version.clone(),
                    enabled: installed.enabled,
                    dependencies,
                })
            })
            .collect()
    }

    /// Disable the enabled mods that depend on `id` (dependents first), with
    /// an attributed error. Called before `id` stops running.
    fn cascade_disable(&self, id: &ModId, reason: StopReason) -> Result<()> {
        let mut state = lock(&self.state);
        let dependents = deps::enabled_dependents(id, &self.dependency_nodes(&state));
        if dependents.is_empty() {
            return Ok(());
        }
        for dependent in &dependents {
            if let Some(entry) = state.mods.get_mut(dependent) {
                entry.enabled = false;
            }
        }
        self.save(&state)?;
        drop(state);
        for dependent in dependents {
            self.unload(&dependent);
            warn!(mod_id = %dependent, dependency = %id, "dependent mod disabled");
            let stopped_by = StoppedBy {
                id: id.clone(),
                reason,
            };
            lock(&self.errors).insert(dependent, Failure::Dependency(stopped_by));
        }
        Ok(())
    }

    fn read_manifest(&self, content_hash: &str) -> Result<ModManifest> {
        let dir = self.store_dir(content_hash);
        let manifest = dir.join(MANIFEST_FILE);
        if !manifest.exists() && crate::claude_plugin::is_claude_plugin(&dir) {
            return ModManifest::from_claude_plugin(crate::claude_plugin::ClaudePlugin::load(
                &dir,
            )?);
        }
        ModManifest::parse(&fs::read_to_string(manifest)?)
    }

    /// Enabled, granted mods built from Claude Code plugins, with the folder
    /// their files live in.
    pub fn enabled_claude_plugins(
        &self,
    ) -> Vec<(ModId, PathBuf, crate::claude_plugin::ClaudePlugin)> {
        let state = lock(&self.state);
        state
            .mods
            .iter()
            .filter(|(_, installed)| installed.enabled)
            .filter_map(|(id, installed)| {
                let manifest = self.read_manifest(&installed.content_hash).ok()?;
                let plugin = manifest.claude_plugin.clone()?;
                ConsentState::evaluate(&manifest.capabilities(), installed.grant.as_ref())
                    .is_granted()
                    .then(|| (id.clone(), self.store_dir(&installed.content_hash), plugin))
            })
            .collect()
    }

    /// MCP servers of `id` the user turned off, by the name its plugin gives
    /// them.
    #[must_use]
    pub fn disabled_mcp_servers(&self, id: &ModId) -> BTreeSet<String> {
        lock(&self.state)
            .mods
            .get(id)
            .map(|installed| installed.disabled_mcp_servers.clone())
            .unwrap_or_default()
    }

    /// Remember whether an MCP server of `id` is on. Updates of the mod keep
    /// the choice; uninstalling it forgets it.
    pub fn set_mcp_server_enabled(&self, id: &ModId, server: &str, enabled: bool) -> Result<()> {
        let mut state = lock(&self.state);
        let disabled = &mut state
            .mods
            .get_mut(id)
            .ok_or_else(|| Error::NotInstalled(id.clone()))?
            .disabled_mcp_servers;
        let changed = if enabled {
            disabled.remove(server)
        } else {
            disabled.insert(server.to_string())
        };
        if changed {
            self.save(&state)?;
        }
        Ok(())
    }

    fn save(&self, state: &ModsState) -> Result<()> {
        self.state_file.save(state)?;
        metrics_support::installed(state.mods.len());
        Ok(())
    }

    fn load_all_enabled(&self) {
        let enabled: Vec<ModId> = lock(&self.state)
            .mods
            .iter()
            .filter(|(_, installed)| installed.enabled)
            .map(|(id, _)| id.clone())
            .collect();
        for id in enabled {
            if let Err(error) = self.load(&id) {
                warn!(mod_id = %id, %error, "failed to load mod");
                lock(&self.errors).insert(id, Failure::Load(error.to_string()));
            }
        }
    }

    // ── Listing ─────────────────────────────────────────────────────────

    #[must_use]
    pub fn list(&self) -> Vec<ModInfo> {
        let state = lock(&self.state).clone();
        state
            .mods
            .iter()
            .map(|(id, installed)| self.info(id, installed))
            .collect()
    }

    pub fn get(&self, id: &ModId) -> Result<ModInfo> {
        let state = lock(&self.state);
        let installed = state
            .mods
            .get(id)
            .ok_or_else(|| Error::NotInstalled(id.clone()))?
            .clone();
        drop(state);
        Ok(self.info(id, &installed))
    }

    fn info(&self, id: &ModId, installed: &InstalledMod) -> ModInfo {
        let manifest = self.read_manifest(&installed.content_hash);
        let owner = Owner::Mod(id.clone());
        let contributions: Vec<String> = self
            .registry
            .ids_for(&owner)
            .iter()
            .map(ToString::to_string)
            .collect();
        let pending_update = installed.pending_update.as_ref().and_then(|pending| {
            let manifest = self.read_manifest(&pending.content_hash).ok()?;
            let requested = manifest.capabilities();
            let missing: CapabilitySet =
                match ConsentState::evaluate(&requested, installed.grant.as_ref()) {
                    ConsentState::Pending { missing, .. } => missing.into_iter().collect(),
                    ConsentState::Granted => CapabilitySet::new(),
                };
            Some(PendingUpdateView {
                signer_changed: pending.signer_changed,
                version: pending.version.clone(),
                consent_hash: pending.consent_hash.clone(),
                capabilities: view(&requested),
                missing: view(&missing),
            })
        });
        let failure = lock(&self.errors).get(id).cloned();
        let denied = installed
            .grant
            .as_ref()
            .map(|grant| view(&grant.denied))
            .unwrap_or_default();
        let skipped_parts = lock(&self.loaded)
            .get(id)
            .map(|loaded| loaded.skipped.clone())
            .unwrap_or_default();
        let skipped = skipped_parts.iter().map(ToString::to_string).collect();
        let trust = match &installed.provenance {
            Some(provenance) if provenance.tier == crate::distribution::index::Tier::Verified => {
                TrustTier::Verified
            },
            Some(_) => TrustTier::Registry,
            None => TrustTier::Local,
        };
        let signature = installed
            .provenance
            .as_ref()
            .map(|provenance| provenance.signature.clone());
        match manifest {
            Ok(manifest) => {
                let requested = manifest.capabilities();
                let nodes = self.dependency_nodes(&lock(&self.state));
                let dependencies = manifest
                    .dependencies
                    .iter()
                    .map(|dependency| DependencyView {
                        id: dependency.id.clone(),
                        requirement: dependency.requirement.to_string(),
                        problem: deps::unmet(std::slice::from_ref(dependency), &nodes)
                            .into_iter()
                            .next(),
                    })
                    .collect();
                ModInfo {
                    id: id.clone(),
                    version: installed.version.clone(),
                    name: manifest.name.clone(),
                    description: manifest.description.clone(),
                    enabled: installed.enabled,
                    loaded: lock(&self.loaded).contains_key(id),
                    source: installed.source.clone(),
                    trust,
                    signature,
                    content_hash: installed.content_hash.clone(),
                    sdk: Some(manifest.sdk),
                    capabilities: view(&requested),
                    denied,
                    consent: ConsentState::evaluate(&requested, installed.grant.as_ref()),
                    granted_by: installed.grant.as_ref().map(|grant| grant.origin),
                    pending_update,
                    contributions,
                    tools: manifest
                        .tools
                        .iter()
                        .map(|tool| tool.name.clone())
                        .collect(),
                    ui: UiSummary {
                        panels: manifest.ui.panels.len(),
                        status: manifest.ui.status.len(),
                        commands: manifest.ui.commands.len(),
                        settings: manifest.ui.settings.len(),
                    },
                    dependencies,
                    skipped,
                    skipped_parts,
                    error: failure.as_ref().map(ToString::to_string),
                    stopped_by: failure.as_ref().and_then(Failure::stopped_by).cloned(),
                    claude_plugin: manifest.claude_plugin.clone(),
                }
            },
            Err(manifest_error) => ModInfo {
                id: id.clone(),
                version: installed.version.clone(),
                name: id.to_string(),
                description: String::new(),
                enabled: installed.enabled,
                loaded: false,
                source: installed.source.clone(),
                trust,
                signature,
                content_hash: installed.content_hash.clone(),
                sdk: None,
                capabilities: Vec::new(),
                denied,
                consent: ConsentState::evaluate(&CapabilitySet::new(), None),
                granted_by: None,
                pending_update,
                contributions,
                tools: Vec::new(),
                ui: UiSummary::default(),
                dependencies: Vec::new(),
                skipped,
                skipped_parts,
                error: Some(manifest_error.to_string()),
                stopped_by: None,
                claude_plugin: None,
            },
        }
    }

    // ── Install / update / uninstall ────────────────────────────────────

    /// Install or update from a local folder. Never grants anything.
    #[tracing::instrument(skip(self), fields(path = %path.display()))]
    pub fn install_local(&self, path: &Path) -> Result<InstallOutcome> {
        let result = self.install_local_inner(path);
        metrics_support::install_outcome(match &result {
            Ok(InstallOutcome::Installed { .. }) => "installed",
            Ok(InstallOutcome::Unchanged { .. }) => "unchanged",
            Ok(InstallOutcome::Updated { .. }) => "updated",
            Ok(InstallOutcome::UpdatePending { .. }) => "update_pending",
            Err(_) => "rejected",
        });
        result
    }

    fn install_local_inner(&self, path: &Path) -> Result<InstallOutcome> {
        let source_path = fs::canonicalize(path)?;
        if source_path.starts_with(fs::canonicalize(&self.settings.dir)?) {
            return Err(Error::Package(
                "cannot install from inside the mods directory".into(),
            ));
        }
        let source = ModSource::LocalPath {
            path: source_path.display().to_string(),
        };
        self.install_dir(&source_path, source, None, None)
    }

    /// Install or update from a folder: a local package, or a release just
    /// extracted from a verified archive (`provenance` and `expected` set).
    pub(super) fn install_dir(
        &self,
        source_path: &Path,
        source: ModSource,
        provenance: Option<Provenance>,
        expected: Option<&ExpectedRelease>,
    ) -> Result<InstallOutcome> {
        let staged = stage_from_dir(
            source_path,
            &self.settings.dir.join("staging"),
            self.settings.package_limits,
        )?;
        let requested = staged.manifest.capabilities();
        if let Some(expected) = expected
            && let Err(error) = expected.check(&staged.manifest, &requested)
        {
            let _ = fs::remove_dir_all(&staged.dir);
            return Err(error);
        }
        if let Some(bytes) = &staged.component_bytes {
            let component = match self.engine.compile(bytes) {
                Ok(component) => component,
                Err(error) => {
                    let _ = fs::remove_dir_all(&staged.dir);
                    return Err(error);
                },
            };
            let checked = self
                .engine
                .check_imports(&component, staged.manifest.sdk, &requested)
                .and_then(|()| {
                    self.engine.check_exports(
                        &component,
                        staged.manifest.sdk,
                        &needed_exports(&staged.manifest),
                    )
                });
            if let Err(error) = checked {
                let _ = fs::remove_dir_all(&staged.dir);
                return Err(error);
            }
        }

        let target = self.store_dir(&staged.content_hash);
        if target.exists() {
            fs::remove_dir_all(&staged.dir)?;
        } else {
            fs::rename(&staged.dir, &target)?;
        }

        let id = staged.manifest.id.clone();
        let now = OffsetDateTime::now_utc();
        let mut state = lock(&self.state);
        let outcome = match state.mods.get_mut(&id) {
            None => {
                state.mods.insert(id.clone(), InstalledMod {
                    version: staged.manifest.version.clone(),
                    content_hash: staged.content_hash.clone(),
                    source,
                    enabled: false,
                    grant: None,
                    pending_update: None,
                    provenance,
                    disabled_mcp_servers: BTreeSet::new(),
                    installed_at: now,
                    updated_at: now,
                });
                info!(mod_id = %id, "mod installed (disabled until consent)");
                InstallOutcome::Installed {
                    id: id.clone(),
                    consent: ConsentState::evaluate(&requested, None),
                }
            },
            Some(installed) if installed.content_hash == staged.content_hash => {
                installed.pending_update = None;
                InstallOutcome::Unchanged { id: id.clone() }
            },
            Some(installed) => {
                let consent = ConsentState::evaluate(&requested, installed.grant.as_ref());
                // The capability list does not describe the programs an `exec`
                // mod runs, so new code under `exec` waits for a new approval.
                let runs_programs = requested.allows(&Capability::Exec);
                // Another signer, or a switch between a local folder and the
                // registry, is handled like a capability widening.
                let signer_changed = match (&installed.provenance, &provenance) {
                    (None, None) => false,
                    (Some(old), Some(new)) => !old.signer.is_kept_by(&new.signer),
                    _ => true,
                };
                if consent.is_granted() && !runs_programs && !signer_changed {
                    installed.version = staged.manifest.version.clone();
                    installed.content_hash = staged.content_hash.clone();
                    installed.source = source;
                    installed.provenance = provenance;
                    installed.pending_update = None;
                    installed.updated_at = now;
                    InstallOutcome::Updated {
                        id: id.clone(),
                        version: staged.manifest.version.clone(),
                    }
                } else {
                    installed.pending_update = Some(PendingUpdate {
                        version: staged.manifest.version.clone(),
                        content_hash: staged.content_hash.clone(),
                        consent_hash: requested.consent_hash(),
                        signer_changed,
                        source: Some(source),
                        provenance,
                    });
                    info!(mod_id = %id, signer_changed, "update waits for consent");
                    InstallOutcome::UpdatePending {
                        id: id.clone(),
                        consent,
                    }
                }
            },
        };
        let reload = matches!(outcome, InstallOutcome::Updated { .. })
            && state
                .mods
                .get(&id)
                .is_some_and(|installed| installed.enabled);
        self.save(&state)?;
        drop(state);
        if reload {
            self.unload(&id);
            self.load_recording_error(&id);
        }
        Ok(outcome)
    }

    /// Remove a mod, its store copy (when unshared) and its storage.
    pub fn uninstall(&self, id: &ModId) -> Result<()> {
        self.cascade_disable(id, StopReason::Uninstalled)?;
        self.unload(id);
        let mut state = lock(&self.state);
        let removed = state
            .mods
            .remove(id)
            .ok_or_else(|| Error::NotInstalled(id.clone()))?;
        let mut hashes = vec![removed.content_hash];
        if let Some(pending) = removed.pending_update {
            hashes.push(pending.content_hash);
        }
        let still_used: BTreeSet<&str> = state
            .mods
            .values()
            .flat_map(|installed| {
                std::iter::once(installed.content_hash.as_str()).chain(
                    installed
                        .pending_update
                        .as_ref()
                        .map(|pending| pending.content_hash.as_str()),
                )
            })
            .collect();
        for hash in hashes
            .iter()
            .filter(|hash| !still_used.contains(hash.as_str()))
        {
            let _ = fs::remove_dir_all(self.store_dir(hash));
        }
        self.save(&state)?;
        drop(state);
        let _ = fs::remove_file(self.kv_path(id));
        let _ = fs::remove_file(self.settings_path(id));
        lock(&self.errors).remove(id);
        info!(mod_id = %id, "mod uninstalled");
        Ok(())
    }

    // ── Consent ─────────────────────────────────────────────────────────

    /// Approve the capability set identified by `consent_hash`: either the
    /// installed version's, or a pending update's (which is then applied).
    /// Non-interactive callers can never grant.
    pub fn grant(&self, id: &ModId, consent_hash: &str, mode: InstallMode) -> Result<ModInfo> {
        self.grant_partial(id, consent_hash, &[], mode)
    }

    /// Like [`Self::grant`], refusing the capabilities in `deny` (each must be
    /// part of the set being approved). Contributions that need a refused
    /// capability are not loaded.
    pub fn grant_partial(
        &self,
        id: &ModId,
        consent_hash: &str,
        deny: &[Capability],
        mode: InstallMode,
    ) -> Result<ModInfo> {
        if mode == InstallMode::NonInteractive {
            return Err(Error::Denied(
                "non-interactive callers cannot grant capabilities".into(),
            ));
        }
        let mut state = lock(&self.state);
        let installed = state
            .mods
            .get(id)
            .ok_or_else(|| Error::NotInstalled(id.clone()))?
            .clone();
        let applying = installed
            .pending_update
            .clone()
            .filter(|pending| pending.consent_hash.as_str() == consent_hash);
        let (content_hash, version, applying_update) = match &applying {
            Some(pending) => (pending.content_hash.clone(), pending.version.clone(), true),
            None => (
                installed.content_hash.clone(),
                installed.version.clone(),
                false,
            ),
        };
        let requested = self.read_manifest(&content_hash)?.capabilities();
        let expected = requested.consent_hash();
        if expected.as_str() != consent_hash {
            return Err(Error::ConsentMismatch {
                mod_id: id.clone(),
                expected: expected.to_string(),
                actual: consent_hash.to_string(),
            });
        }
        let Some(entry) = state.mods.get_mut(id) else {
            return Err(Error::NotInstalled(id.clone()));
        };
        let grant =
            Grant::partial(&requested, deny, GrantOrigin::Interactive).map_err(|unknown| {
                Error::Denied(format!(
                    "cannot refuse `{unknown}`: it is not part of the approved set"
                ))
            })?;
        let reload_grant = entry.enabled && !applying_update;
        entry.grant = Some(grant);
        if let Some(pending) = applying {
            entry.content_hash = content_hash;
            entry.version = version;
            if let Some(source) = pending.source {
                entry.source = source;
            }
            entry.provenance = pending.provenance;
            entry.pending_update = None;
            entry.updated_at = OffsetDateTime::now_utc();
        }
        let reload = (applying_update && entry.enabled) || reload_grant;
        self.save(&state)?;
        drop(state);
        if reload {
            self.unload(id);
            self.load_recording_error(id);
        }
        info!(mod_id = %id, applying_update, denied = deny.len(), "mod capabilities granted");
        self.get(id)
    }

    /// Withdraw consent: the mod is disabled and unloaded immediately.
    pub fn revoke(&self, id: &ModId) -> Result<ModInfo> {
        self.cascade_disable(id, StopReason::Revoked)?;
        self.unload(id);
        let mut state = lock(&self.state);
        let entry = state
            .mods
            .get_mut(id)
            .ok_or_else(|| Error::NotInstalled(id.clone()))?;
        entry.grant = None;
        entry.enabled = false;
        self.save(&state)?;
        drop(state);
        self.get(id)
    }

    // ── Enable / disable ────────────────────────────────────────────────

    pub fn enable(&self, id: &ModId) -> Result<ModInfo> {
        {
            let mut state = lock(&self.state);
            let entry = state
                .mods
                .get(id)
                .ok_or_else(|| Error::NotInstalled(id.clone()))?;
            let requested = self.read_manifest(&entry.content_hash)?.capabilities();
            if let ConsentState::Pending { consent_hash, .. } =
                ConsentState::evaluate(&requested, entry.grant.as_ref())
            {
                return Err(Error::ConsentRequired {
                    mod_id: id.clone(),
                    consent_hash: consent_hash.to_string(),
                });
            }
            let nodes = self.dependency_nodes(&state);
            deps::check_cycle(id, &nodes)?;
            let dependencies = nodes
                .get(id)
                .map(|node| node.dependencies.clone())
                .unwrap_or_default();
            let unmet = deps::unmet(&dependencies, &nodes);
            if !unmet.is_empty() {
                let list: Vec<String> = unmet.iter().map(ToString::to_string).collect();
                return Err(Error::Denied(format!(
                    "{id} cannot be enabled: {}",
                    list.join("; ")
                )));
            }
            if let Some(entry) = state.mods.get_mut(id) {
                entry.enabled = true;
            }
            self.save(&state)?;
        }
        self.unload(id);
        if let Err(error) = self.load(id) {
            lock(&self.errors).insert(id.clone(), Failure::Load(error.to_string()));
            let mut state = lock(&self.state);
            if let Some(entry) = state.mods.get_mut(id) {
                entry.enabled = false;
            }
            self.save(&state)?;
            return Err(error);
        }
        self.get(id)
    }

    pub fn disable(&self, id: &ModId) -> Result<ModInfo> {
        self.cascade_disable(id, StopReason::Disabled)?;
        self.unload(id);
        let mut state = lock(&self.state);
        let entry = state
            .mods
            .get_mut(id)
            .ok_or_else(|| Error::NotInstalled(id.clone()))?;
        entry.enabled = false;
        self.save(&state)?;
        drop(state);
        self.get(id)
    }

    // ── Loading ─────────────────────────────────────────────────────────

    fn load_recording_error(&self, id: &ModId) {
        match self.load(id) {
            Ok(()) => {
                lock(&self.errors).remove(id);
            },
            Err(error) => {
                warn!(mod_id = %id, %error, "failed to reload mod");
                lock(&self.errors).insert(id.clone(), Failure::Load(error.to_string()));
            },
        }
    }

    fn load(&self, id: &ModId) -> Result<()> {
        let installed = lock(&self.state)
            .mods
            .get(id)
            .cloned()
            .ok_or_else(|| Error::NotInstalled(id.clone()))?;
        let manifest = self.read_manifest(&installed.content_hash)?;
        if &manifest.id != id {
            return Err(Error::Package("stored manifest id does not match".into()));
        }
        let requested = manifest.capabilities();
        let Some(grant) = installed
            .grant
            .as_ref()
            .filter(|grant| ConsentState::evaluate(&requested, Some(grant)).is_granted())
        else {
            return Err(Error::ConsentRequired {
                mod_id: id.clone(),
                consent_hash: requested.consent_hash().to_string(),
            });
        };
        // What the mod may use: what it asks for, minus what was refused. A
        // wider old grant adds nothing.
        let effective = grant.effective(&requested);
        let settings = Arc::new(ModSettings::new(
            manifest.ui.settings.clone(),
            self.stored_settings(id),
        ));

        let mut registrations = Vec::new();
        let mut skipped = Vec::new();
        let mut component = None;
        if let Some(relative) = &manifest.component {
            let bytes = fs::read(self.store_dir(&installed.content_hash).join(relative))?;
            let kv = Arc::new(KvStore::open(self.kv_path(id))?);
            let loaded = Arc::new(ModComponent::open(
                Arc::clone(&self.engine),
                &bytes,
                ComponentConfig {
                    mod_id: id.clone(),
                    sdk: manifest.sdk,
                    requested: requested.clone(),
                    granted: effective.clone(),
                    kv,
                    settings: Arc::clone(&settings),
                },
            )?);
            let owner = Owner::Mod(id.clone());
            if effective.allows(&Capability::Tool) {
                for tool in &manifest.tools {
                    let local = LocalId::parse(&format!("tool.{}", tool.name))?;
                    let tool_impl = Arc::new(ModTool::new(tool.clone(), Arc::clone(&loaded)));
                    registrations.push(self.registry.register(
                        ContributionId::new(owner.clone(), local),
                        Contribution::Tool {
                            tool: tool_impl,
                            component_hash: Some(loaded.hash()),
                        },
                    )?);
                }
            } else if !manifest.tools.is_empty() {
                skipped.push(SkippedPart::Tools);
            }
            for hook in &manifest.hooks {
                let events: Vec<_> = hook
                    .events
                    .iter()
                    .copied()
                    .filter(|event| {
                        effective.allows(&Capability::Hook {
                            event: *event,
                            mode: crate::capability::HookMode::Observe,
                        })
                    })
                    .collect();
                if events.len() < hook.events.len() {
                    skipped.push(SkippedPart::HookEvents {
                        hook: hook.id.to_string(),
                    });
                }
                if events.is_empty() {
                    continue;
                }
                let local = LocalId::parse(&format!("hook.{}", hook.id))?;
                let handler = Arc::new(
                    ModHook::new(
                        format!("{id}/{}", hook.id),
                        events,
                        hook.mode,
                        hook.priority,
                        Arc::clone(&loaded),
                    )
                    .with_matcher(hook.matcher.as_deref())?,
                );
                registrations.push(self.registry.register(
                    ContributionId::new(owner.clone(), local),
                    Contribution::Hook(handler),
                )?);
            }
            component = Some(loaded);
        }
        skipped.extend(ui_ops::skipped_surfaces(&manifest, &effective));
        lock(&self.loaded).insert(id.clone(), LoadedMod {
            _registrations: registrations,
            manifest,
            effective,
            component,
            settings,
            skipped,
        });
        lock(&self.errors).remove(id);
        info!(mod_id = %id, version = %installed.version, "mod loaded");
        Ok(())
    }

    fn unload(&self, id: &ModId) {
        if lock(&self.loaded).remove(id).is_some() {
            info!(mod_id = %id, "mod unloaded");
        }
    }

    // ── Core contributions and consumers ────────────────────────────────

    /// Replace the core hook contributions (`core/<local>`). Called each time
    /// the hook registry is rebuilt so config changes take effect.
    pub fn replace_core_hooks(&self, hooks: Vec<(&str, Arc<dyn HookHandler>)>) -> Result<()> {
        let mut core = lock(&self.core);
        core.clear();
        for (local, handler) in hooks {
            core.push(
                self.registry
                    .register(ContributionId::core(local)?, Contribution::Hook(handler))?,
            );
        }
        Ok(())
    }

    /// All hook handlers (core and mods), ready for a `HookRegistry`.
    #[must_use]
    pub fn hook_handlers(&self) -> Vec<Arc<dyn HookHandler>> {
        self.registry
            .hooks()
            .into_iter()
            .map(|(_, handler)| Arc::new(SharedHook(handler)) as Arc<dyn HookHandler>)
            .collect()
    }

    #[must_use]
    pub fn contributions(&self) -> Vec<ContributionInfo> {
        self.registry.list()
    }

    /// Make the tool registry match the loaded mods' tools.
    pub fn sync_tools(&self, tools: &mut ToolRegistry) {
        let mut synced = lock(&self.synced_tools);
        for mod_id in synced.iter() {
            tools.unregister_mod(mod_id);
        }
        synced.clear();
        for (id, tool, component_hash) in self.registry.tools() {
            let Owner::Mod(mod_id) = id.owner() else {
                continue;
            };
            let mod_id = mod_id.to_string();
            tools.register_mod(
                Box::new(SharedTool(tool)),
                mod_id.clone(),
                component_hash.unwrap_or_default(),
            );
            synced.insert(mod_id);
        }
    }

    // ── Shell hook pins (migration of `crates/plugins` hooks) ──────────

    /// Decide which filesystem shell hooks may run. The first call pins every
    /// existing hook as migrated; later calls require approval for new or
    /// changed hooks.
    pub fn admit_shell_hooks(
        &self,
        hooks: &[(String, PathBuf)],
    ) -> BTreeMap<String, HookAdmission> {
        if !self.settings.pin_shell_hooks {
            return hooks
                .iter()
                .map(|(name, _)| (name.clone(), HookAdmission::Allowed))
                .collect();
        }
        let mut state = lock(&self.state);
        let migrating = !state.hooks_migrated;
        let before = state.hook_pins.clone();
        let admissions = hooks
            .iter()
            .map(|(name, dir)| {
                (
                    name.clone(),
                    hook_pins::admit(&mut state, name, dir, migrating),
                )
            })
            .collect();
        state.hooks_migrated = true;
        if (migrating || state.hook_pins != before)
            && let Err(error) = self.save(&state)
        {
            warn!(%error, "failed to persist shell hook pins");
        }
        admissions
    }

    /// Approve a shell hook's current content after a person reviewed it.
    pub fn approve_shell_hook(&self, name: &str, dir: &Path, mode: InstallMode) -> Result<()> {
        if mode == InstallMode::NonInteractive {
            return Err(Error::Denied(
                "non-interactive callers cannot approve shell hooks".into(),
            ));
        }
        let mut state = lock(&self.state);
        hook_pins::approve(&mut state, name, dir)?;
        self.save(&state)
    }
}

/// Exports the component must provide for what the manifest declares.
fn needed_exports(manifest: &ModManifest) -> Vec<Export> {
    let mut needed = Vec::new();
    if !manifest.tools.is_empty() {
        needed.push(Export::Tools);
    }
    if !manifest.hooks.is_empty() {
        needed.push(Export::Hooks);
    }
    if !manifest.ui.panels.is_empty() || manifest.ui.status.iter().any(|item| item.dynamic) {
        needed.push(Export::Ui);
    }
    if !manifest.ui.commands.is_empty() {
        needed.push(Export::Commands);
    }
    needed
}

#[path = "service_ui.rs"]
mod ui_ops;

#[path = "service_registry.rs"]
mod registry_ops;

pub use registry_ops::{ExpectedRelease, RegistryEntryView, UpdateView, require_fresh};

pub use ui_ops::{ModUi, SettingsView, UiEvent};

#[cfg(test)]
#[path = "service_tests.rs"]
mod tests;
