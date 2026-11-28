use {anyhow::Result, clap::Subcommand};

use antre_config::validate::{self, Severity};

#[derive(Subcommand)]
pub enum ConfigAction {
    /// Validate the configuration file and report errors/warnings.
    Check {
        /// Show informational diagnostics in addition to errors and warnings.
        #[arg(long)]
        verbose: bool,
    },
    /// Strip default values from antre.toml, keeping only user overrides.
    Compact,
    /// Print a setting by its dotted path (`server.port`), or the whole
    /// effective config without a path.
    Get { key: Option<String> },
    /// Set a setting by its dotted path. The value is read as TOML (`8080`,
    /// `true`, `["a"]`); anything else is stored as a string.
    Set { key: String, value: String },
    /// Open the config file in `$VISUAL` / `$EDITOR`, then validate it.
    Edit,
    /// Bring the config file up to the current `config_version`.
    Migrate {
        /// Show what would change without writing anything.
        #[arg(long)]
        dry_run: bool,
    },
}

pub async fn handle_config(action: ConfigAction) -> Result<()> {
    match action {
        ConfigAction::Check { verbose } => check(verbose),
        ConfigAction::Compact => compact(),
        ConfigAction::Get { key } => get(key.as_deref()),
        ConfigAction::Set { key, value } => set(&key, &value),
        ConfigAction::Edit => edit(),
        ConfigAction::Migrate { dry_run } => migrate(dry_run),
    }
}

fn get(key: Option<&str>) -> Result<()> {
    let config = antre_config::discover_and_load();
    let rendered = antre_config::toml_path::get(&config, key.unwrap_or_default())?;
    println!("{}", rendered.trim_end());
    Ok(())
}

fn set(key: &str, value: &str) -> Result<()> {
    let path = antre_config::find_or_default_config_path();
    let current = std::fs::read_to_string(&path).unwrap_or_default();
    let updated = antre_config::toml_path::set(&current, key, value)?;
    let result = validate::validate_toml_str(&updated);
    if result.has_errors() {
        print_diagnostics(&result, false);
        anyhow::bail!("not saved: {key} = {value} makes the config invalid");
    }
    let saved = antre_config::save_raw_config(&updated)?;
    eprintln!("Set {key} in {}", saved.display());
    Ok(())
}

fn edit() -> Result<()> {
    let path = antre_config::find_or_default_config_path();
    if !path.exists() {
        antre_config::initialize_config();
    }
    let editor = std::env::var("VISUAL")
        .or_else(|_| std::env::var("EDITOR"))
        .unwrap_or_else(|_| "vi".into());
    let mut parts = editor.split_whitespace();
    let program = parts.next().unwrap_or("vi");
    let status = std::process::Command::new(program)
        .args(parts)
        .arg(&path)
        .status()
        .map_err(|e| anyhow::anyhow!("failed to start {editor}: {e}"))?;
    if !status.success() {
        anyhow::bail!("{editor} exited with {status}");
    }
    check(false)
}

fn migrate(dry_run: bool) -> Result<()> {
    let Some(path) = antre_config::loader::find_config_file() else {
        eprintln!("No config file found.");
        return Ok(());
    };
    match antre_config::migrate::migrate_file(&path, dry_run)? {
        None => eprintln!(
            "{} is already at config_version {}.",
            path.display(),
            antre_config::migrate::CURRENT_VERSION
        ),
        Some(report) => {
            let verb = if dry_run {
                "Would migrate"
            } else {
                "Migrated"
            };
            eprintln!(
                "{verb} {} from config_version {} to {}.",
                path.display(),
                report.from,
                report.to
            );
            for change in &report.changes {
                eprintln!("  - {change}");
            }
            if let Some(backup) = report.backup {
                eprintln!("Backup: {}", backup.display());
            }
        },
    }
    Ok(())
}

/// ANSI color codes.
const RED: &str = "\x1b[31m";
const YELLOW: &str = "\x1b[33m";
const CYAN: &str = "\x1b[36m";
const BOLD: &str = "\x1b[1m";
const RESET: &str = "\x1b[0m";

fn compact() -> Result<()> {
    let (before, after) = antre_config::compact_config()?;
    if before == after {
        eprintln!("Already compact — no default values to strip.");
    } else {
        eprintln!(
            "Compacted: {before} → {after} keys ({} default values removed)",
            before - after
        );
    }
    Ok(())
}

fn check(verbose: bool) -> Result<()> {
    let result = validate::validate(None);

    // Print which file we're checking
    if let Some(ref path) = result.config_path {
        eprintln!("Checking {}\n", path.display());
    } else {
        eprintln!("No config file found; checking defaults.\n");
    }

    if print_diagnostics(&result, verbose) > 0 {
        std::process::exit(1);
    }
    Ok(())
}

/// Print diagnostics and a summary line; returns the number of errors.
fn print_diagnostics(result: &validate::ValidationResult, verbose: bool) -> usize {
    let mut shown = 0;
    for d in &result.diagnostics {
        if d.severity == Severity::Info && !verbose {
            continue;
        }

        let (color, label) = match d.severity {
            Severity::Error => (RED, "error"),
            Severity::Warning => (YELLOW, "warning"),
            Severity::Info => (CYAN, "info"),
        };

        if d.path.is_empty() {
            eprintln!("  {BOLD}{color}{label}{RESET} {}", d.message);
        } else {
            eprintln!("  {BOLD}{color}{label}{RESET} {}: {}", d.path, d.message);
        }
        shown += 1;
    }

    let errors = result.count(Severity::Error);
    let warnings = result.count(Severity::Warning);

    if shown > 0 {
        eprintln!();
    }

    if errors == 0 && warnings == 0 {
        eprintln!("No issues found.");
    } else {
        eprintln!("{errors} error(s), {warnings} warning(s)");
    }

    errors
}
