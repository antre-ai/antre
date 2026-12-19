//! The pages a browser gets outside of the application: unknown address, server error,
//! first-time setup, offline, end of an external sign-in, conversation that is not shared.
//!
//! They carry their own style and script, because some are shown when nothing else can be
//! loaded, and some are served by a short-lived server that has no assets.

mod language;
mod page;
pub mod texts;

pub use {
    language::Language,
    page::{ICON, OutsidePage, PageServer, SignInFailure},
};
