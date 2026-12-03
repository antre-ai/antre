//! wasmtime host for `antre:mods/plugin` components.
//!
//! Each call gets a fresh store and instance (no state survives between calls
//! except through the granted KV store), a fuel budget, a memory limit and an
//! epoch deadline driven by one engine-wide ticker thread. Host imports check
//! the granted capabilities on every call.

use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};

use {
    antre_tools::{
        wasm_component::{
            HttpError as ToolHttpError, HttpHostImpl, HttpRequest as ToolHttpRequest,
        },
        wasm_limits::WasmResourceLimiter,
    },
    sha2::{Digest, Sha256},
    tracing::{debug, error, info, trace, warn},
    wasmtime::component::{Component, ComponentNamedList, HasSelf, Instance, Lift, Linker, Lower},
};

use crate::{
    capability::CapabilitySet,
    error::{Error, Result},
    host_v2::{self, ModSettings},
    id::ModId,
    manifest::SdkVersion,
    metrics_support,
    state::write_atomic,
};

mod bindings {
    wasmtime::component::bindgen!({
        path: "../../wit/mod",
        world: "plugin",
    });
}

use bindings::antre::mods::{host as wit_host, http as wit_http, types as wit_types};

pub(crate) use wit_http::Error as V1HttpError;

/// Interfaces a component may export, looked up by name at call time so
/// every export is optional (`plans/2026-12-03-mods-v2.md` §1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Export {
    Tools,
    Hooks,
    Ui,
    Commands,
}

impl Export {
    fn interface(self) -> &'static str {
        match self {
            Self::Tools => "tools",
            Self::Hooks => "hooks",
            Self::Ui => "ui",
            Self::Commands => "commands",
        }
    }

    fn name(self, sdk: SdkVersion) -> String {
        format!("antre:mods/{}@{}", self.interface(), sdk.wit_version())
    }
}

const MAX_LOG_LINE: usize = 2048;
const MAX_LOGS_PER_CALL: usize = 100;
const MAX_KV_KEY: usize = 256;

/// Limits applied to every call into a mod component.
#[derive(Debug, Clone)]
pub struct HostLimits {
    pub fuel: u64,
    pub memory_bytes: usize,
    pub timeout: Duration,
    pub epoch_interval: Duration,
    pub max_output_bytes: usize,
    pub http_timeout: Duration,
    pub max_http_response_bytes: usize,
}

impl Default for HostLimits {
    fn default() -> Self {
        Self {
            fuel: 50_000_000,
            memory_bytes: 32 * 1024 * 1024,
            timeout: Duration::from_secs(10),
            epoch_interval: Duration::from_millis(50),
            max_output_bytes: 1024 * 1024,
            http_timeout: Duration::from_secs(15),
            max_http_response_bytes: 4 * 1024 * 1024,
        }
    }
}

/// Engine-wide epoch ticker. One thread for all mods; each store's deadline
/// is expressed in ticks of this clock.
struct EpochTicker {
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl EpochTicker {
    fn start(engine: wasmtime::Engine, interval: Duration) -> Result<Self> {
        let stop = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&stop);
        let handle = std::thread::Builder::new()
            .name("antre-mods-epoch".into())
            .spawn(move || {
                while !flag.load(Ordering::Relaxed) {
                    std::thread::sleep(interval);
                    engine.increment_epoch();
                }
            })
            .map_err(|error| Error::Wasm(format!("cannot start epoch ticker: {error}")))?;
        Ok(Self {
            stop,
            handle: Some(handle),
        })
    }
}

impl Drop for EpochTicker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// Shared wasmtime engine configured for fuel and epoch interruption.
pub struct ModEngine {
    engine: wasmtime::Engine,
    limits: HostLimits,
    _ticker: EpochTicker,
}

impl ModEngine {
    pub fn new(limits: HostLimits) -> Result<Arc<Self>> {
        let mut config = wasmtime::Config::new();
        config.wasm_component_model(true);
        config.consume_fuel(true);
        config.epoch_interruption(true);
        let engine = wasmtime::Engine::new(&config)
            .map_err(|error| Error::Wasm(format!("cannot create engine: {error}")))?;
        let interval = limits.epoch_interval.max(Duration::from_millis(1));
        let ticker = EpochTicker::start(engine.clone(), interval)?;
        Ok(Arc::new(Self {
            engine,
            limits,
            _ticker: ticker,
        }))
    }

    #[must_use]
    pub fn limits(&self) -> &HostLimits {
        &self.limits
    }

    fn deadline_ticks(&self) -> u64 {
        let interval = self.limits.epoch_interval.max(Duration::from_millis(1));
        let ticks = self.limits.timeout.as_nanos() / interval.as_nanos();
        u64::try_from(ticks).unwrap_or(u64::MAX).max(1) + 1
    }

    pub fn compile(&self, bytes: &[u8]) -> Result<Component> {
        Component::new(&self.engine, bytes)
            .map_err(|error| Error::Package(format!("invalid component: {error:#}")))
    }

    /// Static check: refuse a component that imports anything outside the mod
    /// world of its SDK and WASI, or imports HTTP without any `net` capability.
    pub fn check_imports(
        &self,
        component: &Component,
        sdk: SdkVersion,
        requested: &CapabilitySet,
    ) -> Result<()> {
        let component_type = component.component_type();
        for (name, _) in component_type.imports(&self.engine) {
            classify_import(name, sdk, requested)?;
        }
        Ok(())
    }

    /// Static check: the component exports every interface its manifest uses.
    pub fn check_exports(
        &self,
        component: &Component,
        sdk: SdkVersion,
        needed: &[Export],
    ) -> Result<()> {
        for export in needed {
            let name = export.name(sdk);
            if component.get_export_index(None, &name).is_none() {
                return Err(Error::Package(format!(
                    "the manifest declares {} contributions but the component does not export `{name}`",
                    export.interface()
                )));
            }
        }
        Ok(())
    }
}

fn classify_import(name: &str, sdk: SdkVersion, requested: &CapabilitySet) -> Result<()> {
    let (interface, version) = name.split_once('@').unwrap_or((name, ""));
    if interface.starts_with("antre:mods/") && version != sdk.wit_version() {
        return Err(Error::Denied(format!(
            "component imports `{name}` but the manifest targets SDK {}",
            match sdk {
                SdkVersion::V0_1 => "0.1",
                SdkVersion::V0_2 => "0.2",
            }
        )));
    }
    match interface {
        "antre:mods/types" | "antre:mods/host" => Ok(()),
        "antre:mods/http" if requested.net_hosts().is_empty() => Err(Error::Denied(
            "component imports antre:mods/http but the manifest declares no `net` hosts".into(),
        )),
        "antre:mods/http" => Ok(()),
        _ if interface.starts_with("wasi:sockets/") || interface.starts_with("wasi:http/") => {
            Err(Error::Denied(format!(
                "component imports `{name}`; network access goes through antre:mods/http"
            )))
        },
        _ if interface.starts_with("wasi:") => Ok(()),
        _ => Err(Error::Denied(format!(
            "component imports `{name}`, which is not part of the mod API"
        ))),
    }
}

/// Per-mod key/value store persisted as JSON, bounded by the storage quota.
pub struct KvStore {
    path: PathBuf,
    data: Mutex<BTreeMap<String, String>>,
}

impl KvStore {
    pub fn open(path: PathBuf) -> Result<Self> {
        let data = match std::fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str(&text)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            path,
            data: Mutex::new(data),
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, BTreeMap<String, String>> {
        self.data.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn used_bytes(data: &BTreeMap<String, String>) -> u64 {
        data.iter()
            .map(|(key, value)| (key.len() + value.len()) as u64)
            .sum()
    }

    pub fn get(&self, key: &str) -> Option<String> {
        self.lock().get(key).cloned()
    }

    pub fn set(&self, key: &str, value: &str, quota: u64) -> std::result::Result<(), String> {
        if key.is_empty() || key.len() > MAX_KV_KEY {
            return Err(format!("keys must be 1-{MAX_KV_KEY} bytes"));
        }
        let mut data = self.lock();
        let previous = data.insert(key.to_string(), value.to_string());
        if Self::used_bytes(&data) > quota {
            match previous {
                Some(old) => data.insert(key.to_string(), old),
                None => data.remove(key),
            };
            return Err(format!("storage quota of {quota} bytes exceeded"));
        }
        self.persist(&data)
    }

    pub fn delete(&self, key: &str) -> std::result::Result<(), String> {
        let mut data = self.lock();
        if data.remove(key).is_some() {
            self.persist(&data)?;
        }
        Ok(())
    }

    fn persist(&self, data: &BTreeMap<String, String>) -> std::result::Result<(), String> {
        let bytes = serde_json::to_vec(data).map_err(|error| error.to_string())?;
        write_atomic(&self.path, &bytes).map_err(|error| error.to_string())
    }
}

/// Host-side state the component's imports run against.
pub(crate) struct HostState {
    pub(crate) mod_id: ModId,
    pub(crate) granted: CapabilitySet,
    pub(crate) kv: Arc<KvStore>,
    pub(crate) http: Option<HttpHostImpl>,
    pub(crate) settings: Arc<ModSettings>,
    pub(crate) logs: usize,
}

impl HostState {
    fn deny(&self, capability: &'static str) -> String {
        metrics_support::denial(&self.mod_id.to_string(), capability);
        warn!(mod_id = %self.mod_id, capability, "mod capability denied");
        format!("capability denied: {capability}")
    }

    fn storage_quota(&self) -> std::result::Result<u64, String> {
        self.granted
            .storage_quota()
            .ok_or_else(|| self.deny("storage"))
    }
}

/// Log levels shared by both SDK versions.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Level {
    Trace,
    Debug,
    Info,
    Warn,
    Error,
}

impl HostState {
    pub(crate) fn log_line(&mut self, level: Level, message: &str) {
        self.logs += 1;
        if self.logs > MAX_LOGS_PER_CALL {
            return;
        }
        let message: String = message.chars().take(MAX_LOG_LINE).collect();
        let mod_id = &self.mod_id;
        match level {
            Level::Trace => trace!(%mod_id, "{message}"),
            Level::Debug => debug!(%mod_id, "{message}"),
            Level::Info => info!(%mod_id, "{message}"),
            Level::Warn => warn!(%mod_id, "{message}"),
            Level::Error => error!(%mod_id, "{message}"),
        }
    }

    pub(crate) fn kv_read(&mut self, key: &str) -> std::result::Result<Option<String>, String> {
        self.storage_quota()?;
        Ok(self.kv.get(key))
    }

    pub(crate) fn kv_write(&mut self, key: &str, value: &str) -> std::result::Result<(), String> {
        let quota = self.storage_quota()?;
        self.kv.set(key, value, quota)
    }

    pub(crate) fn kv_remove(&mut self, key: &str) -> std::result::Result<(), String> {
        self.storage_quota()?;
        self.kv.delete(key)
    }

    /// Run an HTTP request after the grant check. Errors are the 0.1 WIT
    /// variant; the 0.2 binding converts them.
    pub(crate) fn http_send(
        &mut self,
        request: ToolHttpRequest,
    ) -> std::result::Result<wit_http::Response, wit_http::Error> {
        let host = url_host(&request.url).map_err(wit_http::Error::InvalidUrl)?;
        let hosts = self.granted.net_hosts();
        if !hosts.iter().any(|allowed| allowed.matches(&host)) {
            return Err(wit_http::Error::Denied(format!(
                "{}: host `{host}` is not granted",
                self.deny("net")
            )));
        }
        let Some(http) = &self.http else {
            return Err(wit_http::Error::Denied(self.deny("net")));
        };
        let response = http.handle_request(request).map_err(map_http_error)?;
        Ok(wit_http::Response {
            status: response.status,
            headers: response.headers,
            body: response.body,
            content_type: response.content_type,
        })
    }
}

impl wit_types::Host for HostState {}

impl wit_host::Host for HostState {
    fn log(&mut self, level: wit_types::LogLevel, message: String) {
        let level = match level {
            wit_types::LogLevel::Trace => Level::Trace,
            wit_types::LogLevel::Debug => Level::Debug,
            wit_types::LogLevel::Info => Level::Info,
            wit_types::LogLevel::Warn => Level::Warn,
            wit_types::LogLevel::Error => Level::Error,
        };
        self.log_line(level, &message);
    }

    fn kv_get(&mut self, key: String) -> std::result::Result<Option<String>, String> {
        self.kv_read(&key)
    }

    fn kv_set(&mut self, key: String, value: String) -> std::result::Result<(), String> {
        self.kv_write(&key, &value)
    }

    fn kv_delete(&mut self, key: String) -> std::result::Result<(), String> {
        self.kv_remove(&key)
    }
}

impl wit_http::Host for HostState {
    fn send(
        &mut self,
        request: wit_http::Request,
    ) -> std::result::Result<wit_http::Response, wit_http::Error> {
        self.http_send(ToolHttpRequest {
            method: request.method,
            url: request.url,
            headers: request.headers,
            body: request.body,
            timeout_ms: request.timeout_ms,
            max_response_bytes: request.max_response_bytes,
        })
    }
}

fn url_host(url: &str) -> std::result::Result<String, String> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or_else(|| "only http and https URLs are allowed".to_string())?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.contains('@') {
        return Err("credentials in URLs are not allowed".into());
    }
    let host = if authority.starts_with('[') {
        return Err("IP literals are not allowed".into());
    } else {
        authority.split(':').next().unwrap_or_default()
    };
    if host.is_empty() {
        return Err("URL has no host".into());
    }
    Ok(host.to_ascii_lowercase())
}

fn map_http_error(error: ToolHttpError) -> wit_http::Error {
    match error {
        ToolHttpError::InvalidUrl(message) => wit_http::Error::InvalidUrl(message),
        ToolHttpError::BlockedUrl(message) => wit_http::Error::BlockedUrl(message),
        ToolHttpError::Timeout(message) => wit_http::Error::Timeout(message),
        ToolHttpError::Network(message) => wit_http::Error::Network(message),
        ToolHttpError::Status(status) => wit_http::Error::Status(status),
        ToolHttpError::TooLarge(size) => wit_http::Error::TooLarge(size),
        ToolHttpError::Other(message) => wit_http::Error::Other(message),
    }
}

pub(crate) struct StoreState {
    limiter: WasmResourceLimiter,
    table: wasmtime_wasi::ResourceTable,
    wasi: wasmtime_wasi::WasiCtx,
    pub(crate) host: HostState,
}

impl wasmtime_wasi::WasiView for StoreState {
    fn ctx(&mut self) -> wasmtime_wasi::WasiCtxView<'_> {
        wasmtime_wasi::WasiCtxView {
            ctx: &mut self.wasi,
            table: &mut self.table,
        }
    }
}

/// What a component is bound to besides its bytes.
pub struct ComponentConfig {
    pub mod_id: ModId,
    pub sdk: SdkVersion,
    /// The manifest's capabilities, for the static import check.
    pub requested: CapabilitySet,
    /// What host imports may do.
    pub granted: CapabilitySet,
    pub kv: Arc<KvStore>,
    pub settings: Arc<ModSettings>,
}

/// A compiled, import-checked mod component bound to its grant.
pub struct ModComponent {
    engine: Arc<ModEngine>,
    component: Component,
    linker: Linker<StoreState>,
    mod_id: ModId,
    sdk: SdkVersion,
    granted: CapabilitySet,
    kv: Arc<KvStore>,
    http: Option<HttpHostImpl>,
    settings: Arc<ModSettings>,
    hash: [u8; 32],
}

impl ModComponent {
    /// Compile an SDK 0.1 component without settings. Shorthand for tests and
    /// callers that predate SDK 0.2.
    pub fn new(
        engine: Arc<ModEngine>,
        mod_id: ModId,
        bytes: &[u8],
        requested: &CapabilitySet,
        granted: CapabilitySet,
        kv: Arc<KvStore>,
    ) -> Result<Self> {
        Self::open(engine, bytes, ComponentConfig {
            mod_id,
            sdk: SdkVersion::V0_1,
            requested: requested.clone(),
            granted,
            kv,
            settings: Arc::new(ModSettings::default()),
        })
    }

    /// Compile `bytes`, check imports against the manifest's capabilities and
    /// bind host imports to the grant.
    pub fn open(engine: Arc<ModEngine>, bytes: &[u8], config: ComponentConfig) -> Result<Self> {
        let ComponentConfig {
            mod_id,
            sdk,
            requested,
            granted,
            kv,
            settings,
        } = config;
        let component = engine.compile(bytes)?;
        engine.check_imports(&component, sdk, &requested)?;

        let mut linker = Linker::new(&engine.engine);
        wasmtime_wasi::p2::add_to_linker_sync(&mut linker)
            .map_err(|error| Error::Wasm(format!("cannot link WASI: {error}")))?;
        bindings::Plugin::add_to_linker::<StoreState, HasSelf<HostState>>(
            &mut linker,
            |state: &mut StoreState| &mut state.host,
        )
        .map_err(|error| Error::Wasm(format!("cannot link mod host: {error}")))?;
        host_v2::add_to_linker(&mut linker)?;

        let hosts = granted.net_hosts();
        let http = if hosts.is_empty() {
            None
        } else {
            let allowlist = hosts.iter().map(|host| host.suffix().to_string()).collect();
            Some(
                HttpHostImpl::new(
                    engine.limits.http_timeout,
                    engine.limits.max_http_response_bytes,
                    Vec::new(),
                    Some(allowlist),
                    Default::default(),
                )
                .map_err(|error| Error::Wasm(format!("cannot create HTTP host: {error}")))?,
            )
        };

        let mut hash = [0u8; 32];
        hash.copy_from_slice(&Sha256::digest(bytes));
        Ok(Self {
            engine,
            component,
            linker,
            mod_id,
            sdk,
            granted,
            kv,
            http,
            settings,
            hash,
        })
    }

    #[must_use]
    pub fn sdk(&self) -> SdkVersion {
        self.sdk
    }

    #[must_use]
    pub fn settings(&self) -> &Arc<ModSettings> {
        &self.settings
    }

    #[must_use]
    pub fn hash(&self) -> [u8; 32] {
        self.hash
    }

    #[must_use]
    pub fn mod_id(&self) -> &ModId {
        &self.mod_id
    }

    #[must_use]
    pub fn granted(&self) -> &CapabilitySet {
        &self.granted
    }

    fn instantiate(&self) -> Result<(wasmtime::Store<StoreState>, Instance)> {
        let limits = &self.engine.limits;
        let state = StoreState {
            limiter: WasmResourceLimiter::new(limits.memory_bytes),
            table: wasmtime_wasi::ResourceTable::new(),
            wasi: wasmtime_wasi::WasiCtxBuilder::new().build(),
            host: HostState {
                mod_id: self.mod_id.clone(),
                granted: self.granted.clone(),
                kv: Arc::clone(&self.kv),
                http: self.http.clone(),
                settings: Arc::clone(&self.settings),
                logs: 0,
            },
        };
        let mut store = wasmtime::Store::new(&self.engine.engine, state);
        store.limiter(|state| &mut state.limiter);
        store
            .set_fuel(limits.fuel)
            .map_err(|error| Error::Wasm(error.to_string()))?;
        store.set_epoch_deadline(self.engine.deadline_ticks());
        let instance = self
            .linker
            .instantiate(&mut store, &self.component)
            .map_err(|error| describe_failure("instantiate", &error))?;
        Ok((store, instance))
    }

    /// Call `<export>.<func>` in a fresh instance. A missing export is an
    /// error naming it, not a trap.
    fn call_export<Params, Results>(
        &self,
        export: Export,
        func: &str,
        params: Params,
    ) -> Result<Results>
    where
        Params: ComponentNamedList + Lower + Send + Sync,
        Results: ComponentNamedList + Lift + Send + Sync,
    {
        let stage = format!("{}.{func}", export.interface());
        let (mut store, instance) = self.instantiate()?;
        let name = export.name(self.sdk);
        let missing = || Error::Wasm(format!("component does not export `{name}#{func}`"));
        let interface = instance
            .get_export_index(&mut store, None, &name)
            .ok_or_else(missing)?;
        let index = instance
            .get_export_index(&mut store, Some(&interface), func)
            .ok_or_else(missing)?;
        let typed = instance
            .get_typed_func::<Params, Results>(&mut store, &index)
            .map_err(|error| Error::Wasm(format!("{stage} has the wrong signature: {error}")))?;
        typed
            .call(&mut store, params)
            .map_err(|error| describe_failure(&stage, &error))
    }

    fn call_string_pair(
        &self,
        export: Export,
        func: &str,
        first: &str,
        second: &str,
    ) -> Result<std::result::Result<String, String>> {
        let (result,) = self.call_export::<(&str, &str), (std::result::Result<String, String>,)>(
            export,
            func,
            (first, second),
        )?;
        match &result {
            Ok(text) | Err(text) => self.check_output(text)?,
        }
        Ok(result)
    }

    /// Call `ui.render`. Blocking: run it on a blocking thread.
    pub fn render(
        &self,
        surface: &str,
        context_json: &str,
    ) -> Result<std::result::Result<String, String>> {
        self.timed("ui", || {
            self.call_string_pair(Export::Ui, "render", surface, context_json)
        })
    }

    /// Call `ui.on-event`. Blocking: run it on a blocking thread.
    pub fn on_event(
        &self,
        surface: &str,
        event_json: &str,
    ) -> Result<std::result::Result<String, String>> {
        self.timed("ui", || {
            self.call_string_pair(Export::Ui, "on-event", surface, event_json)
        })
    }

    /// Call `commands.run`. Blocking: run it on a blocking thread.
    pub fn run_command(
        &self,
        id: &str,
        args_json: &str,
    ) -> Result<std::result::Result<String, String>> {
        self.timed("command", || {
            self.call_string_pair(Export::Commands, "run", id, args_json)
        })
    }

    fn timed<T>(
        &self,
        kind: &'static str,
        work: impl FnOnce() -> Result<std::result::Result<T, String>>,
    ) -> Result<std::result::Result<T, String>> {
        let started = Instant::now();
        let result = work();
        metrics_support::call(
            &self.mod_id.to_string(),
            kind,
            started.elapsed().as_secs_f64(),
            !matches!(result, Ok(Ok(_))),
        );
        result
    }

    fn check_output(&self, text: &str) -> Result<()> {
        if text.len() > self.engine.limits.max_output_bytes {
            return Err(Error::Wasm(format!(
                "output of {} bytes exceeds the {} byte limit",
                text.len(),
                self.engine.limits.max_output_bytes
            )));
        }
        Ok(())
    }

    /// Call `tools.call`. Blocking: run it on a blocking thread.
    pub fn call_tool(
        &self,
        name: &str,
        params_json: &str,
    ) -> Result<std::result::Result<String, String>> {
        let started = Instant::now();
        let result = self.call_tool_inner(name, params_json);
        metrics_support::call(
            &self.mod_id.to_string(),
            "tool",
            started.elapsed().as_secs_f64(),
            !matches!(result, Ok(Ok(_))),
        );
        result
    }

    fn call_tool_inner(
        &self,
        name: &str,
        params_json: &str,
    ) -> Result<std::result::Result<String, String>> {
        self.call_string_pair(Export::Tools, "call", name, params_json)
    }

    /// Call `hooks.handle`. Blocking: run it on a blocking thread.
    pub fn handle_hook(
        &self,
        event: &str,
        payload_json: &str,
    ) -> Result<std::result::Result<Option<String>, String>> {
        let started = Instant::now();
        let result = self.handle_hook_inner(event, payload_json);
        metrics_support::call(
            &self.mod_id.to_string(),
            "hook",
            started.elapsed().as_secs_f64(),
            result.is_err(),
        );
        result
    }

    fn handle_hook_inner(
        &self,
        event: &str,
        payload_json: &str,
    ) -> Result<std::result::Result<Option<String>, String>> {
        let (result,) = self
            .call_export::<(&str, &str), (std::result::Result<Option<String>, String>,)>(
                Export::Hooks,
                "handle",
                (event, payload_json),
            )?;
        match &result {
            Ok(Some(text)) | Err(text) => self.check_output(text)?,
            Ok(None) => {},
        }
        Ok(result)
    }
}

fn describe_failure(stage: &str, error: &wasmtime::Error) -> Error {
    let cause = match error.downcast_ref::<wasmtime::Trap>() {
        Some(wasmtime::Trap::OutOfFuel) => "fuel exhausted".to_string(),
        Some(wasmtime::Trap::Interrupt) => "time limit exceeded".to_string(),
        Some(trap) => format!("trap: {trap}"),
        None => format!("{error:#}"),
    };
    Error::Wasm(format!("{stage} failed: {cause}"))
}

#[cfg(test)]
#[path = "host_tests.rs"]
mod tests;
