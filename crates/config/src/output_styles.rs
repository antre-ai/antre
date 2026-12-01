//! Claude Code output styles (`.claude/output-styles/*.md`) loaded as modes.
//!
//! A style is Markdown with optional YAML frontmatter (`name`, `description`);
//! the body is the instruction text. Each style becomes a [`ModePreset`], so it
//! is switched per session with `/mode` (or `/output-style`) like any mode.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::RwLock,
};

use tracing::{debug, warn};

use crate::schema::{ModePreset, default_mode_presets};

/// Output style files of enabled Claude Code plugin mods, as
/// `(plugin name, file)`, set by the gateway as plugins are enabled and
/// removed.
static PLUGIN_STYLES: RwLock<Vec<(String, PathBuf)>> = RwLock::new(Vec::new());

/// Replace the output styles contributed by plugin mods.
pub fn set_plugin_styles(styles: Vec<(String, PathBuf)>) {
    *PLUGIN_STYLES
        .write()
        .unwrap_or_else(|error| error.into_inner()) = styles;
}

#[derive(Debug, Default, serde::Deserialize)]
#[serde(default)]
struct StyleFrontmatter {
    name: Option<String>,
    description: Option<String>,
}

/// Parse an output style file. `file_stem` names the style when the
/// frontmatter has no `name`. Returns the mode id and the preset, or `None`
/// for a style with no instructions.
#[must_use]
pub fn parse_output_style(content: &str, file_stem: &str) -> Option<(String, ModePreset)> {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    let (frontmatter, body) = split_frontmatter(content);
    // Claude Code loads a style whose frontmatter does not parse, without fields.
    let fm: StyleFrontmatter = frontmatter
        .and_then(|yaml| serde_yaml::from_str(yaml).ok())
        .unwrap_or_default();
    let body = body.trim();
    if body.is_empty() {
        return None;
    }
    let name = fm
        .name
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| file_stem.to_string());
    let id = mode_id(&name);
    if id.is_empty() {
        return None;
    }
    Some((id, ModePreset {
        name: Some(name),
        description: fm.description.map(|value| value.trim().to_string()),
        prompt: body.to_string(),
    }))
}

/// Mode ids are lowercase with spaces as `-`, so `/mode Explanatory` and
/// `/mode explanatory` pick the same style.
fn mode_id(name: &str) -> String {
    name.trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("-")
}

fn split_frontmatter(content: &str) -> (Option<&str>, &str) {
    let Some(rest) = content
        .strip_prefix("---")
        .filter(|rest| rest.starts_with('\n') || rest.starts_with("\r\n"))
    else {
        return (None, content);
    };
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        if offset > 0 && line.trim_end() == "---" {
            return (Some(&rest[..offset]), &rest[offset + line.len()..]);
        }
        offset += line.len();
    }
    (None, content)
}

/// Directories scanned for styles, lowest priority first:
/// `~/.claude/output-styles`, then each `.claude/output-styles` from the
/// repository root (the nearest directory holding `.git`, or the filesystem
/// root) down to `start`.
#[must_use]
pub fn output_style_dirs(home: Option<&Path>, start: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = home
        .map(|home| home.join(".claude").join("output-styles"))
        .into_iter()
        .collect();
    let mut project = Vec::new();
    for dir in start.ancestors() {
        let candidate = dir.join(".claude").join("output-styles");
        if !dirs.contains(&candidate) {
            project.push(candidate);
        }
        if dir.join(".git").exists() {
            break;
        }
    }
    project.reverse();
    dirs.extend(project);
    dirs
}

/// Load the styles in `dirs`, later directories replacing earlier ones.
pub fn load_output_styles(dirs: &[PathBuf]) -> HashMap<String, ModePreset> {
    let mut styles = HashMap::new();
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        let mut paths: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_file() && path.extension().is_some_and(|ext| ext == "md"))
            .collect();
        paths.sort();
        for path in paths {
            let stem = path
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned())
                .unwrap_or_default();
            match std::fs::read_to_string(&path) {
                Ok(content) => match parse_output_style(&content, &stem) {
                    Some((id, preset)) => {
                        debug!(id = %id, path = %path.display(), "loaded output style");
                        styles.insert(id, preset);
                    },
                    None => debug!(path = %path.display(), "skipped empty output style"),
                },
                Err(error) => {
                    warn!(path = %path.display(), %error, "failed to read output style");
                },
            }
        }
    }
    styles
}

/// Discover styles from the standard Claude Code locations, then those of
/// plugin mods under `<plugin>:<style>` ids (never replacing another style).
pub fn discover_output_styles() -> HashMap<String, ModePreset> {
    let home = crate::loader::home_dir();
    let cwd = std::env::current_dir().unwrap_or_default();
    let mut styles = load_output_styles(&output_style_dirs(home.as_deref(), &cwd));
    let plugin_styles = PLUGIN_STYLES
        .read()
        .unwrap_or_else(|error| error.into_inner())
        .clone();
    for (id, preset) in load_plugin_styles(&plugin_styles) {
        styles.entry(id).or_insert(preset);
    }
    styles
}

/// Styles of plugin mods, named `<plugin>:<style>` as Claude Code scopes them.
fn load_plugin_styles(files: &[(String, PathBuf)]) -> Vec<(String, ModePreset)> {
    files
        .iter()
        .filter_map(|(plugin, path)| {
            let stem = path.file_stem()?.to_string_lossy().into_owned();
            let content = std::fs::read_to_string(path).ok()?;
            let (id, mut preset) = parse_output_style(&content, &stem)?;
            let name = preset.name.clone().unwrap_or_else(|| stem.clone());
            preset.name = Some(format!("{plugin}:{name}"));
            Some((format!("{plugin}:{id}"), preset))
        })
        .collect()
}

/// Add discovered styles to the mode presets. A mode set in `antre.toml`
/// wins; a style replaces a built-in mode of the same id.
pub fn merge_output_styles(
    presets: &mut HashMap<String, ModePreset>,
    styles: HashMap<String, ModePreset>,
) {
    let builtins = default_mode_presets();
    for (id, style) in styles {
        let replaceable = presets
            .get(&id)
            .is_none_or(|existing| builtins.get(&id) == Some(existing));
        if replaceable {
            presets.insert(id, style);
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frontmatter_names_the_style() {
        let (id, preset) = parse_output_style(
            "---\nname: My Style\ndescription: Short answers\nkeep-coding-instructions: true\n---\n\n# Rules\nBe brief.\n",
            "file",
        )
        .unwrap();
        assert_eq!(id, "my-style");
        assert_eq!(preset.name.as_deref(), Some("My Style"));
        assert_eq!(preset.description.as_deref(), Some("Short answers"));
        assert_eq!(preset.prompt, "# Rules\nBe brief.");
    }

    #[test]
    fn file_name_is_the_default_name() {
        let (id, preset) = parse_output_style("Answer in haiku.", "Haiku").unwrap();
        assert_eq!(id, "haiku");
        assert_eq!(preset.name.as_deref(), Some("Haiku"));
        assert!(preset.description.is_none());
    }

    #[test]
    fn broken_yaml_still_loads_the_body() {
        let (id, preset) = parse_output_style("---\nname: [\n---\nBody", "fallback").unwrap();
        assert_eq!(id, "fallback");
        assert_eq!(preset.prompt, "Body");
    }

    #[test]
    fn empty_styles_are_skipped() {
        assert!(parse_output_style("---\nname: x\n---\n\n", "x").is_none());
        assert!(parse_output_style("text", "  ").is_none());
    }

    #[test]
    fn plugin_styles_are_scoped_by_plugin() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("terse.md");
        std::fs::write(&file, "---\nname: Terse\n---\nOne line.").unwrap();
        let styles = load_plugin_styles(&[
            ("deploy-tools".into(), file),
            ("other".into(), tmp.path().join("missing.md")),
        ]);
        assert_eq!(styles.len(), 1);
        assert_eq!(styles[0].0, "deploy-tools:terse");
        assert_eq!(styles[0].1.name.as_deref(), Some("deploy-tools:Terse"));
        assert_eq!(styles[0].1.prompt, "One line.");
    }

    #[test]
    fn dirs_stop_at_the_repository_root() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        let sub = repo.join("sub");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(&sub).unwrap();
        let home = tmp.path().join("home");
        let dirs = output_style_dirs(Some(&home), &sub);
        assert_eq!(dirs, vec![
            home.join(".claude/output-styles"),
            repo.join(".claude/output-styles"),
            sub.join(".claude/output-styles"),
        ]);
    }

    #[test]
    fn nearest_style_wins_and_toml_modes_are_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let user = tmp.path().join("user");
        let project = tmp.path().join("project");
        std::fs::create_dir_all(&user).unwrap();
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(user.join("terse.md"), "user version").unwrap();
        std::fs::write(project.join("terse.md"), "project version").unwrap();
        std::fs::write(project.join("concise.md"), "style concise").unwrap();
        std::fs::write(project.join("review.md"), "style review").unwrap();
        std::fs::write(project.join("notes.txt"), "ignored").unwrap();

        let styles = load_output_styles(&[user, project]);
        assert_eq!(styles["terse"].prompt, "project version");
        assert!(!styles.contains_key("notes"));

        let mut presets = default_mode_presets();
        presets.insert("review".into(), ModePreset {
            prompt: "from antre.toml".into(),
            ..Default::default()
        });
        merge_output_styles(&mut presets, styles);
        assert_eq!(presets["terse"].prompt, "project version");
        assert_eq!(presets["concise"].prompt, "style concise");
        assert_eq!(presets["review"].prompt, "from antre.toml");
    }
}
