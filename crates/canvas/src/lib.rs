//! Design canvas: design artifacts, their versions, exports, and the
//! sandboxed render origin that serves them.
//!
//! A design is a directory under `data_dir/designs/<id>/` (entry
//! `index.html`), with metadata and an append-only version list in SQLite.
//! The agent edits it with the regular file tools; [`hook`] versions it once
//! per turn. See `docs/src/canvas.md`.

pub mod artifacts;
pub mod bridge;
pub mod comments;
pub mod csp;
pub mod design_systems;
pub mod error;
pub mod events;
pub mod export;
pub mod frames;
pub mod hook;
mod migration;
pub mod paths;
pub mod publish;
pub mod reason;
pub mod render;
pub mod render_base;
pub mod server;
pub mod service;
pub mod store;
pub mod token;
pub mod tools;
pub mod vendor;
pub mod versions;

pub use {
    artifacts::{ArtifactFilter, DesignArtifacts, ExportRecord},
    comments::{Comment, NewComment},
    error::{Error, Result},
    events::{CanvasEvent, CanvasEventSink, Visibility},
    frames::{FrameKind, FrameNetwork, StageFrame},
    migration::{repair_shared_version, run_migrations},
    paths::DesignId,
    publish::{CreatedShare, PublishedSnapshot, ShareBackend},
    reason::VersionReason,
    render::{BrowserRenderer, DesignRenderer},
    service::{
        CanvasService, CanvasServiceParts, CanvasSettings, ExportFormat, LinkTarget, Viewport,
    },
    store::{Design, DesignFilter, DesignStore, DesignVersion},
};
