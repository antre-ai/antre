//! Raw bytes of the workspace files the Files pane previews (images, PDFs,
//! audio, video) and of 3D models with the files they refer to. Same path
//! rules as the Files pane, plus an extension allowlist so the route can
//! never serve a page on the app origin.

use std::{
    io::Read,
    path::{Path, PathBuf},
};

use antre_tools::fs::shared::FsPathPolicy;

use {
    super::{
        files::PaneFilesError,
        workspace::{self},
    },
    crate::{files::LocalFilesService, state::GatewayState},
};

/// Largest file the viewer loads.
pub const MAX_RAW_BYTES: u64 = 64 * 1024 * 1024;

/// Served extensions and their media types: models with their buffers,
/// materials and textures, then the media the Files pane previews. No HTML,
/// SVG or other type a browser could run as a page.
const RAW_TYPES: &[(&str, &str)] = &[
    ("glb", "model/gltf-binary"),
    ("gltf", "model/gltf+json"),
    ("bin", "application/octet-stream"),
    ("obj", "model/obj"),
    ("mtl", "model/mtl"),
    ("stl", "model/stl"),
    ("fbx", "application/octet-stream"),
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("ktx2", "image/ktx2"),
    ("gif", "image/gif"),
    ("avif", "image/avif"),
    ("bmp", "image/bmp"),
    ("ico", "image/x-icon"),
    ("pdf", "application/pdf"),
    ("mp4", "video/mp4"),
    ("m4v", "video/mp4"),
    ("webm", "video/webm"),
    ("mov", "video/quicktime"),
    ("mp3", "audio/mpeg"),
    ("m4a", "audio/mp4"),
    ("wav", "audio/wav"),
    ("ogg", "audio/ogg"),
    ("oga", "audio/ogg"),
    ("opus", "audio/ogg"),
    ("flac", "audio/flac"),
];

/// What the bytes are for: a preview reads only the allowlisted types, a
/// download takes any file and always comes back as opaque bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RawUse {
    Preview,
    Download,
}

#[derive(Debug, PartialEq, Eq)]
pub struct RawFile {
    pub bytes: Vec<u8>,
    pub content_type: &'static str,
}

#[derive(Debug, thiserror::Error)]
pub enum RawError {
    #[error("this session has no workspace")]
    NoWorkspace,
    #[error("this type of file cannot be previewed")]
    Unsupported,
    #[error("the path is outside the session's workspace")]
    Outside,
    #[error("file is too large to preview ({0} bytes)")]
    TooLarge(u64),
    #[error(transparent)]
    Files(#[from] PaneFilesError),
}

/// Media type served for `path`, `None` when its extension is not allowed.
#[must_use]
pub fn content_type(path: &str) -> Option<&'static str> {
    let name = path.rsplit('/').next()?;
    let (_, extension) = name.rsplit_once('.')?;
    let extension = extension.to_ascii_lowercase();
    RAW_TYPES
        .iter()
        .find(|(known, _)| *known == extension)
        .map(|(_, media)| *media)
}

/// The workspace-relative form of `requested`: absolute paths must lie
/// inside `root`, relative ones are kept as they are.
pub fn logical_path(root: &Path, requested: &str) -> Result<String, RawError> {
    if !requested.starts_with('/') {
        return Ok(requested.to_string());
    }
    let relative = Path::new(requested)
        .strip_prefix(root)
        .map_err(|_| RawError::Outside)?;
    relative
        .to_str()
        .map(str::to_string)
        .ok_or(RawError::Outside)
}

pub fn read_raw(
    root: &Path,
    policy: &FsPathPolicy,
    requested: &str,
    purpose: RawUse,
) -> Result<RawFile, RawError> {
    let content_type = match (purpose, content_type(requested)) {
        (RawUse::Download, _) => "application/octet-stream",
        (RawUse::Preview, Some(media)) => media,
        (RawUse::Preview, None) => return Err(RawError::Unsupported),
    };
    let path = logical_path(root, requested)?;
    if let Some(reason) = policy.check(&root.join(&path)) {
        return Err(PaneFilesError::Denied(reason).into());
    }
    let service = LocalFilesService::new(root).map_err(PaneFilesError::from)?;
    let opened = service.open_download(&path).map_err(PaneFilesError::from)?;
    let size = opened.metadata.size_bytes.unwrap_or(0);
    if size > MAX_RAW_BYTES {
        return Err(RawError::TooLarge(size));
    }
    let mut bytes = Vec::with_capacity(usize::try_from(size).unwrap_or_default());
    opened
        .file
        .take(MAX_RAW_BYTES)
        .read_to_end(&mut bytes)
        .map_err(PaneFilesError::from)?;
    Ok(RawFile {
        bytes,
        content_type,
    })
}

async fn canonical_root(state: &GatewayState, session_key: &str) -> Option<PathBuf> {
    let root = workspace::resolve_root(state, session_key).await;
    let path = root.path()?.to_path_buf();
    tokio::task::spawn_blocking(move || path.canonicalize().ok())
        .await
        .ok()
        .flatten()
}

/// Read a file of a session's workspace, for a preview or a download.
#[tracing::instrument(skip(state))]
pub async fn read_session_file(
    state: &GatewayState,
    session_key: &str,
    path: &str,
    purpose: RawUse,
) -> Result<RawFile, RawError> {
    let root = canonical_root(state, session_key)
        .await
        .ok_or(RawError::NoWorkspace)?;
    let config = state.config();
    let policy = FsPathPolicy::new(&config.tools.fs.allow_paths, &config.tools.fs.deny_paths)
        .map_err(|_| PaneFilesError::Denied("invalid [tools.fs] path lists"))?;
    let path = path.to_string();
    let result = tokio::task::spawn_blocking(move || read_raw(&root, &policy, &path, purpose))
        .await
        .map_err(|error| PaneFilesError::Io(std::io::Error::other(error)))?;
    #[cfg(feature = "metrics")]
    antre_metrics::counter!(
        "antre_workspace_raw_reads_total",
        "outcome" => if result.is_ok() { "ok" } else { "error" }
    )
    .increment(1);
    result
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn workspace() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("out")).unwrap();
        std::fs::write(root.join("out/cube.glb"), b"glTF\x02\0\0\0").unwrap();
        std::fs::write(root.join("out/cube.STL"), b"solid cube").unwrap();
        std::fs::write(root.join("index.html"), b"<script>alert(1)</script>").unwrap();
        std::fs::write(root.join("secret.obj"), b"v 0 0 0").unwrap();
        (dir, root)
    }

    #[test]
    fn models_and_textures_have_media_types() {
        assert_eq!(content_type("a/b.glb"), Some("model/gltf-binary"));
        assert_eq!(content_type("a/B.GLTF"), Some("model/gltf+json"));
        assert_eq!(content_type("tex.JPG"), Some("image/jpeg"));
        assert_eq!(content_type("x.fbx"), Some("application/octet-stream"));
        assert_eq!(content_type("page.html"), None);
        assert_eq!(content_type("image.svg"), None);
        assert_eq!(content_type("glb"), None);
        assert_eq!(content_type("dir.glb/readme"), None);
    }

    #[test]
    fn downloads_take_any_file_as_opaque_bytes_within_the_same_rules() {
        let (_dir, root) = workspace();
        let policy = FsPathPolicy::default();
        let page = read_raw(&root, &policy, "index.html", RawUse::Download).unwrap();
        assert_eq!(page.content_type, "application/octet-stream");
        assert_eq!(page.bytes, b"<script>alert(1)</script>");
        assert!(read_raw(&root, &policy, "../x.txt", RawUse::Download).is_err());
        assert!(matches!(
            read_raw(&root, &policy, "/etc/passwd", RawUse::Download),
            Err(RawError::Outside)
        ));
    }

    #[test]
    fn previewed_media_have_media_types_and_pages_still_do_not() {
        assert_eq!(content_type("report.PDF"), Some("application/pdf"));
        assert_eq!(content_type("clip.webm"), Some("video/webm"));
        assert_eq!(content_type("voice.mp3"), Some("audio/mpeg"));
        assert_eq!(content_type("anim.gif"), Some("image/gif"));
        for page in ["a.htm", "a.xhtml", "a.svg", "a.md", "a.js", "a.xml"] {
            assert_eq!(content_type(page), None, "{page}");
        }
    }

    #[test]
    fn reads_a_model_by_relative_or_absolute_path() {
        let (_dir, root) = workspace();
        let policy = FsPathPolicy::default();
        let relative = read_raw(&root, &policy, "out/cube.glb", RawUse::Preview).unwrap();
        assert_eq!(relative.content_type, "model/gltf-binary");
        assert_eq!(&relative.bytes[..4], b"glTF");
        let absolute = format!("{}/out/cube.STL", root.display());
        assert_eq!(
            read_raw(&root, &policy, &absolute, RawUse::Preview)
                .unwrap()
                .bytes,
            b"solid cube"
        );
    }

    #[test]
    fn refuses_pages_paths_outside_and_denied_files() {
        let (_dir, root) = workspace();
        let policy = FsPathPolicy::default();
        assert!(matches!(
            read_raw(&root, &policy, "index.html", RawUse::Preview),
            Err(RawError::Unsupported)
        ));
        assert!(matches!(
            read_raw(&root, &policy, "/etc/model.glb", RawUse::Preview),
            Err(RawError::Outside)
        ));
        assert!(read_raw(&root, &policy, "../x.glb", RawUse::Preview).is_err());
        assert!(read_raw(&root, &policy, "out/../out/cube.glb", RawUse::Preview).is_err());
        let deny = FsPathPolicy::new(&[], &[format!("{}/secret.obj", root.display())]).unwrap();
        assert!(matches!(
            read_raw(&root, &deny, "secret.obj", RawUse::Preview),
            Err(RawError::Files(PaneFilesError::Denied(_)))
        ));
    }

    #[cfg(unix)]
    #[test]
    fn does_not_follow_symlinks() {
        let (_dir, root) = workspace();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("m.glb"), b"glTF").unwrap();
        std::os::unix::fs::symlink(outside.path().join("m.glb"), root.join("link.glb")).unwrap();
        assert!(read_raw(&root, &FsPathPolicy::default(), "link.glb", RawUse::Preview).is_err());
    }

    #[test]
    fn missing_files_are_errors() {
        let (_dir, root) = workspace();
        assert!(matches!(
            read_raw(
                &root,
                &FsPathPolicy::default(),
                "out/none.glb",
                RawUse::Preview
            ),
            Err(RawError::Files(_))
        ));
    }
}
