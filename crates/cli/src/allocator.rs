//! jemalloc as the global allocator, tuned to hand freed pages back to the OS.

use std::ffi::{CStr, c_char, c_void};

#[global_allocator]
static GLOBAL: tikv_jemallocator::Jemalloc = tikv_jemallocator::Jemalloc;

/// `dirty_decay_ms` and `muzzy_decay_ms` control how fast freed pages are
/// purged (lower = faster return to the OS); `background_thread` purges
/// asynchronously instead of stalling allocations. jemalloc only runs that
/// thread on Linux and prints a warning at every start elsewhere.
#[cfg(target_os = "linux")]
const CONF: &CStr = c"dirty_decay_ms:1000,muzzy_decay_ms:1000,background_thread:true";
#[cfg(not(target_os = "linux"))]
const CONF: &CStr = c"dirty_decay_ms:1000,muzzy_decay_ms:1000";

/// tikv-jemalloc-sys builds jemalloc with the `_rjem_` prefix unless its
/// `unprefixed_malloc_on_supported_platforms` feature is on, so jemalloc reads
/// `_rjem_malloc_conf`: a plain `malloc_conf` symbol is silently ignored.
///
/// SAFETY: the only definition of the symbol in the program, pointing at a
/// NUL-terminated string that lives for the whole program.
#[allow(unsafe_code, non_upper_case_globals)]
#[unsafe(export_name = "_rjem_malloc_conf")]
static malloc_conf: Option<&'static c_char> = Some(unsafe { &*CONF.as_ptr() });

/// Read a jemalloc option through `mallctl`.
#[allow(unsafe_code)]
fn option<T: Copy + Default>(name: &CStr) -> Option<T> {
    let mut value = T::default();
    let mut len = size_of::<T>();
    // SAFETY: `value` is a `T` of `len` bytes, the size `mallctl` writes for
    // the options read here; no new value is passed.
    let status = unsafe {
        tikv_jemalloc_sys::mallctl(
            name.as_ptr(),
            (&raw mut value).cast::<c_void>(),
            &raw mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    (status == 0 && len == size_of::<T>()).then_some(value)
}

/// The decay jemalloc actually runs with, to tell from the logs whether
/// [`CONF`] was read.
pub fn log_config() {
    tracing::debug!(
        dirty_decay_ms = option::<isize>(c"opt.dirty_decay_ms"),
        muzzy_decay_ms = option::<isize>(c"opt.muzzy_decay_ms"),
        background_thread = option::<bool>(c"opt.background_thread"),
        "jemalloc configuration"
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jemalloc_reads_the_configuration() {
        assert_eq!(option::<isize>(c"opt.dirty_decay_ms"), Some(1000));
        assert_eq!(option::<isize>(c"opt.muzzy_decay_ms"), Some(1000));
        assert_eq!(
            option::<bool>(c"opt.background_thread"),
            Some(cfg!(target_os = "linux"))
        );
    }
}
