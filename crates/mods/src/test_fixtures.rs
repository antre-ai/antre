//! Hand-written component fixtures (WAT) shared by the host and service
//! tests, so they run without a wasm32 toolchain. They implement the
//! canonical ABI by hand: `tools.call` returns a pointer to
//! `{tag: u8, ptr: u32, len: u32}`, `hooks.handle` to
//! `{tag: u8, (opt_tag: u8, ptr, len) | (ptr, len)}`.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use {crate::host::HostLimits, std::time::Duration};

pub(crate) const OK_JSON_AT: u32 = 48; // "{\"ok\":true}" (11 bytes)
pub(crate) const STORED_AT: u32 = 80; // "\"stored\"" (8 bytes)
pub(crate) const REASON_AT: u32 = 96; // "nope" (4 bytes)
pub(crate) const MODIFIED_AT: u32 = 112; // "{\"x\":1}" (7 bytes)

/// Build a plugin component. `call` and `handle` are core function bodies
/// with signature `(param i32 i32 i32 i32) (result i32)`.
pub(crate) fn plugin(call: &str, handle: &str) -> Vec<u8> {
    let wat = format!(
        r#"(component
  (import "antre:mods/host@0.1.0" (instance $host
    (export "kv-get" (func (param "key" string) (result (result (option string) (error string)))))
    (export "kv-set" (func (param "key" string) (param "value" string) (result (result (error string)))))
  ))
  (core module $Mem
    (memory (export "memory") 1)
    (global $bump (mut i32) (i32.const 8192))
    (func (export "realloc") (param i32 i32 i32 i32) (result i32)
      (local $ret i32)
      (global.set $bump
        (i32.and
          (i32.add (global.get $bump) (i32.sub (local.get 2) (i32.const 1)))
          (i32.xor (i32.sub (local.get 2) (i32.const 1)) (i32.const -1))))
      (local.set $ret (global.get $bump))
      (global.set $bump (i32.add (global.get $bump) (local.get 3)))
      (local.get $ret)))
  (core instance $mem (instantiate $Mem))
  (core func $kv_set (canon lower (func $host "kv-set") (memory (core memory $mem "memory")) (realloc (core func $mem "realloc"))))
  (core func $kv_get (canon lower (func $host "kv-get") (memory (core memory $mem "memory")) (realloc (core func $mem "realloc"))))
  (core module $Main
    (import "mem" "memory" (memory 1))
    (import "host" "kv-set" (func $kv_set (param i32 i32 i32 i32 i32)))
    (import "host" "kv-get" (func $kv_get (param i32 i32 i32)))
    (data (i32.const 16) "key")
    (data (i32.const 32) "value")
    (data (i32.const {OK_JSON_AT}) "{{\"ok\":true}}")
    (data (i32.const {STORED_AT}) "\"stored\"")
    (data (i32.const {REASON_AT}) "nope")
    (data (i32.const {MODIFIED_AT}) "{{\"x\":1}}")
    (func (export "call") (param i32 i32 i32 i32) (result i32) {call})
    (func (export "handle") (param i32 i32 i32 i32) (result i32) {handle}))
  (core instance $main (instantiate $Main
    (with "mem" (instance $mem))
    (with "host" (instance (export "kv-set" (func $kv_set)) (export "kv-get" (func $kv_get))))))
  (func $call (param "name" string) (param "params-json" string) (result (result string (error string)))
    (canon lift (core func $main "call") (memory (core memory $mem "memory")) (realloc (core func $mem "realloc"))))
  (func $handle (param "event" string) (param "payload-json" string) (result (result (option string) (error string)))
    (canon lift (core func $main "handle") (memory (core memory $mem "memory")) (realloc (core func $mem "realloc"))))
  (instance $tools (export "call" (func $call)))
  (instance $hooks (export "handle" (func $handle)))
  (export "antre:mods/tools@0.1.0" (instance $tools))
  (export "antre:mods/hooks@0.1.0" (instance $hooks))
)"#
    );
    wat::parse_str(&wat).expect("fixture WAT must parse")
}

pub(crate) fn ok_string(ptr: &str, len: &str) -> String {
    format!(
        "(i32.store8 (i32.const 256) (i32.const 0)) (i32.store (i32.const 260) {ptr}) (i32.store (i32.const 264) {len}) (i32.const 256)"
    )
}

pub(crate) fn err_string(ptr: &str, len: &str) -> String {
    format!(
        "(i32.store8 (i32.const 256) (i32.const 1)) (i32.store (i32.const 260) {ptr}) (i32.store (i32.const 264) {len}) (i32.const 256)"
    )
}

pub(crate) fn call_ok_json() -> String {
    ok_string(&format!("(i32.const {OK_JSON_AT})"), "(i32.const 11)")
}

/// Echo the params string back.
pub(crate) fn call_echo() -> String {
    ok_string("(local.get 2)", "(local.get 3)")
}

pub(crate) fn call_spin() -> String {
    "(loop $l (br $l)) (unreachable)".to_string()
}

pub(crate) fn call_grow(pages: u32) -> String {
    format!(
        "(if (i32.eq (memory.grow (i32.const {pages})) (i32.const -1)) (then (unreachable))) {}",
        call_ok_json()
    )
}

pub(crate) fn call_kv_set() -> String {
    format!(
        "(call $kv_set (i32.const 16) (i32.const 3) (i32.const 32) (i32.const 5) (i32.const 512))
         (if (result i32) (i32.eqz (i32.load8_u (i32.const 512)))
           (then {})
           (else {}))",
        ok_string(&format!("(i32.const {STORED_AT})"), "(i32.const 8)"),
        err_string("(i32.load (i32.const 516))", "(i32.load (i32.const 520))"),
    )
}

/// Read back `key` and return its value (or `null` JSON when absent).
pub(crate) fn call_kv_get() -> String {
    format!(
        "(call $kv_get (i32.const 16) (i32.const 3) (i32.const 512))
         (if (result i32) (i32.load8_u (i32.const 512))
           (then {})
           (else (if (result i32) (i32.load8_u (i32.const 516))
             (then {})
             (else {}))))",
        err_string("(i32.load (i32.const 516))", "(i32.load (i32.const 520))"),
        ok_string("(i32.load (i32.const 520))", "(i32.load (i32.const 524))"),
        ok_string(&format!("(i32.const {STORED_AT})"), "(i32.const 0)"),
    )
}

pub(crate) fn call_big_output(len: u32) -> String {
    ok_string("(i32.const 4096)", &format!("(i32.const {len})"))
}

pub(crate) fn call_tool_error() -> String {
    err_string(&format!("(i32.const {REASON_AT})"), "(i32.const 4)")
}

pub(crate) fn handle_continue() -> String {
    "(i32.store8 (i32.const 300) (i32.const 0)) (i32.store8 (i32.const 304) (i32.const 0)) (i32.const 300)".to_string()
}

pub(crate) fn handle_modify() -> String {
    format!(
        "(i32.store8 (i32.const 300) (i32.const 0)) (i32.store8 (i32.const 304) (i32.const 1)) (i32.store (i32.const 308) (i32.const {MODIFIED_AT})) (i32.store (i32.const 312) (i32.const 7)) (i32.const 300)"
    )
}

pub(crate) fn handle_block() -> String {
    format!(
        "(i32.store8 (i32.const 300) (i32.const 1)) (i32.store (i32.const 304) (i32.const {REASON_AT})) (i32.store (i32.const 308) (i32.const 4)) (i32.const 300)"
    )
}

pub(crate) fn test_limits() -> HostLimits {
    HostLimits {
        fuel: 5_000_000,
        memory_bytes: 2 * 1024 * 1024,
        timeout: Duration::from_millis(300),
        epoch_interval: Duration::from_millis(10),
        max_output_bytes: 1024,
        ..HostLimits::default()
    }
}

/// JSON string as WAT data: quotes and backslashes escaped.
fn wat_data(text: &str) -> String {
    text.replace('\\', "\\\\").replace('"', "\\\"")
}

pub(crate) const UI_PANEL_VIEW: &str = r#"{"type":"stack","children":[{"type":"text","text":"Board panel","emphasis":"strong"},{"type":"keyValue","items":[{"label":"Open","value":"3"}]},{"type":"button","label":"Say hello","action":"hello"},{"type":"form","submit":{"label":"Send","action":"send"},"children":[{"type":"textField","name":"note","label":"Note"}]},{"type":"text","text":"<b>literal</b>"}]}"#;
pub(crate) const UI_STATUS_VIEW: &str = r#"{"type":"badge","text":"live","tone":"success"}"#;
pub(crate) const UI_REACTION_HEAD: &str = r#"{"view":{"type":"text","text":"Hello, "#;
pub(crate) const UI_REACTION_TAIL: &str =
    r#""},"effects":[{"type":"toast","text":"Clicked","tone":"success"}]}"#;
pub(crate) const UI_COMMAND_REACTION: &str =
    r#"{"effects":[{"type":"toast","text":"Refreshed"},{"type":"openPanel","panel":"main"}]}"#;

/// An SDK 0.2 component exporting only `ui` and `commands`:
/// - `render` returns the status view for an 11-byte surface (`status.live`)
///   and the panel view otherwise;
/// - `on-event` reads the `greeting` setting and answers with a text view
///   "Hello, <greeting>" plus a toast;
/// - `run` answers with a toast and an `openPanel` effect.
pub(crate) fn plugin_v2_ui() -> Vec<u8> {
    let panel_len = UI_PANEL_VIEW.len();
    let status_len = UI_STATUS_VIEW.len();
    let head_len = UI_REACTION_HEAD.len();
    let tail_len = UI_REACTION_TAIL.len();
    let command_len = UI_COMMAND_REACTION.len();
    let (panel, status, head, tail, command) = (
        wat_data(UI_PANEL_VIEW),
        wat_data(UI_STATUS_VIEW),
        wat_data(UI_REACTION_HEAD),
        wat_data(UI_REACTION_TAIL),
        wat_data(UI_COMMAND_REACTION),
    );
    let wat = format!(
        r#"(component
  (import "antre:mods/host@0.2.0" (instance $host
    (export "setting-get" (func (param "key" string) (result (result (option string) (error string)))))
  ))
  (core module $Mem
    (memory (export "memory") 1)
    (global $bump (mut i32) (i32.const 16384))
    (func (export "realloc") (param i32 i32 i32 i32) (result i32)
      (local $ret i32)
      (global.set $bump
        (i32.and
          (i32.add (global.get $bump) (i32.sub (local.get 2) (i32.const 1)))
          (i32.xor (i32.sub (local.get 2) (i32.const 1)) (i32.const -1))))
      (local.set $ret (global.get $bump))
      (global.set $bump (i32.add (global.get $bump) (local.get 3)))
      (local.get $ret)))
  (core instance $mem (instantiate $Mem))
  (core func $setting_get (canon lower (func $host "setting-get") (memory (core memory $mem "memory")) (realloc (core func $mem "realloc"))))
  (core module $Main
    (import "mem" "memory" (memory 1))
    (import "host" "setting-get" (func $setting_get (param i32 i32 i32)))
    (data (i32.const 16) "greeting")
    (data (i32.const 1024) "{panel}")
    (data (i32.const 3072) "{status}")
    (data (i32.const 3584) "{head}")
    (data (i32.const 3840) "{tail}")
    (data (i32.const 4096) "{command}")
    (func $ok (param $ptr i32) (param $len i32) (result i32)
      (i32.store8 (i32.const 256) (i32.const 0))
      (i32.store (i32.const 260) (local.get $ptr))
      (i32.store (i32.const 264) (local.get $len))
      (i32.const 256))
    (func (export "render") (param i32 i32 i32 i32) (result i32)
      (if (result i32) (i32.eq (local.get 1) (i32.const 11))
        (then (call $ok (i32.const 3072) (i32.const {status_len})))
        (else (call $ok (i32.const 1024) (i32.const {panel_len})))))
    (func (export "on-event") (param i32 i32 i32 i32) (result i32)
      (local $len i32)
      (call $setting_get (i32.const 16) (i32.const 8) (i32.const 512))
      (if (i32.and
            (i32.eqz (i32.load8_u (i32.const 512)))
            (i32.ne (i32.load8_u (i32.const 516)) (i32.const 0)))
        (then (local.set $len (i32.load (i32.const 524)))))
      (memory.copy (i32.const 8192) (i32.const 3584) (i32.const {head_len}))
      (if (local.get $len)
        (then (memory.copy (i32.add (i32.const 8192) (i32.const {head_len})) (i32.load (i32.const 520)) (local.get $len))))
      (memory.copy (i32.add (i32.add (i32.const 8192) (i32.const {head_len})) (local.get $len)) (i32.const 3840) (i32.const {tail_len}))
      (call $ok (i32.const 8192) (i32.add (i32.add (i32.const {head_len}) (i32.const {tail_len})) (local.get $len))))
    (func (export "run") (param i32 i32 i32 i32) (result i32)
      (call $ok (i32.const 4096) (i32.const {command_len}))))
  (core instance $main (instantiate $Main
    (with "mem" (instance $mem))
    (with "host" (instance (export "setting-get" (func $setting_get))))))
  (func $render (param "surface" string) (param "context-json" string) (result (result string (error string)))
    (canon lift (core func $main "render") (memory (core memory $mem "memory")) (realloc (core func $mem "realloc"))))
  (func $on_event (param "surface" string) (param "event-json" string) (result (result string (error string)))
    (canon lift (core func $main "on-event") (memory (core memory $mem "memory")) (realloc (core func $mem "realloc"))))
  (func $run (param "id" string) (param "args-json" string) (result (result string (error string)))
    (canon lift (core func $main "run") (memory (core memory $mem "memory")) (realloc (core func $mem "realloc"))))
  (instance $ui (export "render" (func $render)) (export "on-event" (func $on_event)))
  (instance $commands (export "run" (func $run)))
  (export "antre:mods/ui@0.2.0" (instance $ui))
  (export "antre:mods/commands@0.2.0" (instance $commands))
)"#
    );
    wat::parse_str(&wat).expect("fixture WAT must parse")
}
