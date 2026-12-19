//! `/loop [interval] <prompt>`: run a prompt again on an interval, or at
//! delays the agent picks with `schedule_wakeup`. See `docs/src/loops.md`.

mod answer;
mod command;
mod rpc;
mod runner;
mod store;
mod tool;

pub(crate) use {
    answer::LoopError,
    rpc::{rpc_command, rpc_get, rpc_stop, run_command},
    runner::{install, stop},
    tool::ScheduleWakeupTool,
};
