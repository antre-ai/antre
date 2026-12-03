//! Host imports of `antre:mods@0.2.0` (`wit/mod-0.2`). Same checks as 0.1,
//! plus `host.setting-get` over the mod's own declared settings.

use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};

use {
    antre_tools::wasm_component::HttpRequest as ToolHttpRequest,
    wasmtime::component::{HasSelf, Linker},
};

use crate::{
    error::{Error, Result},
    host::{HostState, Level, StoreState},
    ui::SettingDecl,
};

mod bindings {
    wasmtime::component::bindgen!({
        path: "../../wit/mod-0.2",
        world: "plugin",
    });
}

use bindings::antre::mods::{host as wit_host, http as wit_http, types as wit_types};

/// A mod's declared settings and the values a person stored, shared between
/// the service (which writes) and running components (which read).
#[derive(Debug, Default)]
pub struct ModSettings {
    decls: Vec<SettingDecl>,
    values: Mutex<BTreeMap<String, serde_json::Value>>,
}

impl ModSettings {
    #[must_use]
    pub fn new(decls: Vec<SettingDecl>, values: BTreeMap<String, serde_json::Value>) -> Self {
        Self {
            decls,
            values: Mutex::new(values),
        }
    }

    /// Replace the stored values (already validated by the service).
    pub fn replace(&self, values: BTreeMap<String, serde_json::Value>) {
        *self
            .values
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = values;
    }

    /// The value a component sees for `key`, defaults applied.
    pub fn get(&self, key: &str) -> std::result::Result<Option<String>, String> {
        let Some(decl) = self.decls.iter().find(|decl| decl.key.as_str() == key) else {
            return Err(format!("setting `{key}` is not declared in the manifest"));
        };
        let stored = self
            .values
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .get(key)
            .filter(|value| !value.is_null() && decl.check_value(value).is_ok())
            .cloned();
        let value = stored.unwrap_or_else(|| decl.default_value());
        Ok(match value {
            serde_json::Value::Null => None,
            serde_json::Value::String(text) => Some(text),
            other => Some(other.to_string()),
        })
    }
}

pub(crate) fn add_to_linker(linker: &mut Linker<StoreState>) -> Result<()> {
    bindings::Plugin::add_to_linker::<StoreState, HasSelf<HostState>>(
        linker,
        |state: &mut StoreState| &mut state.host,
    )
    .map_err(|error| Error::Wasm(format!("cannot link mod host 0.2: {error}")))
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

    fn setting_get(&mut self, key: String) -> std::result::Result<Option<String>, String> {
        Arc::clone(&self.settings).get(&key)
    }
}

impl wit_http::Host for HostState {
    fn send(
        &mut self,
        request: wit_http::Request,
    ) -> std::result::Result<wit_http::Response, wit_http::Error> {
        use crate::host::V1HttpError as V1;
        self.http_send(ToolHttpRequest {
            method: request.method,
            url: request.url,
            headers: request.headers,
            body: request.body,
            timeout_ms: request.timeout_ms,
            max_response_bytes: request.max_response_bytes,
        })
        .map(|response| wit_http::Response {
            status: response.status,
            headers: response.headers,
            body: response.body,
            content_type: response.content_type,
        })
        .map_err(|error| match error {
            V1::Denied(message) => wit_http::Error::Denied(message),
            V1::InvalidUrl(message) => wit_http::Error::InvalidUrl(message),
            V1::BlockedUrl(message) => wit_http::Error::BlockedUrl(message),
            V1::Timeout(message) => wit_http::Error::Timeout(message),
            V1::Network(message) => wit_http::Error::Network(message),
            V1::Status(status) => wit_http::Error::Status(status),
            V1::TooLarge(size) => wit_http::Error::TooLarge(size),
            V1::Other(message) => wit_http::Error::Other(message),
        })
    }
}
