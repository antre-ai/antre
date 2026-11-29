//! Antre desktop shell. The mobile apps load the library directly.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() -> std::process::ExitCode {
    antre_shell_lib::desktop_main()
}
