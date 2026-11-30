//! Windows gives a process's main thread 1 MiB of stack. A debug build used to
//! overflow it while parsing `--version`, which only the Windows CI smoke test
//! noticed. Capping the stack the same way reproduces it on Unix.

#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::process::Command;

#[test]
fn starts_with_a_one_mebibyte_main_thread_stack() {
    for arg in ["--version", "--help"] {
        let output = Command::new("sh")
            .args(["-c", r#"ulimit -s 1024 && exec "$0" "$1""#])
            .arg(env!("CARGO_BIN_EXE_antre"))
            .arg(arg)
            .output()
            .expect("run antre under sh");
        assert!(
            output.status.success(),
            "antre {arg} failed with a 1 MiB stack: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}
