pub(crate) mod auth;
mod handlers;
mod pty;
mod session;
mod session_handlers;
mod tmux;
mod types;
pub(crate) mod view_access;
mod websocket;

// Re-export the public API (same surface as the original single-file module).
pub use {
    handlers::{
        api_terminal_windows_create_handler, api_terminal_windows_handler,
        api_terminal_ws_upgrade_handler,
    },
    session_handlers::{
        api_session_tabs_create_handler, api_session_tabs_delete_handler, api_session_tabs_handler,
        api_session_ws_handler,
    },
};
