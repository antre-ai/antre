//! Background shell commands: `exec` with `background: true`, the
//! `shell_output` / `shell_stop` tools and the `shell_tasks.*` RPCs.
//! See `docs/src/background-commands.md`.

mod rpc;
mod runner;
mod store;
mod tools;

pub(crate) use {
    rpc::{background, list, output, stop},
    runner::{attach, background_exec},
    tools::{ShellOutputTool, ShellStopTool},
};
