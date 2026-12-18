//! CLI subcommand for exporting and importing Antre data archives.

use std::path::{Path, PathBuf};

use {
    antre_portable::{ExportManifest, ExportOptions},
    anyhow::Context,
    clap::Subcommand,
};

use crate::accounts::{Accounts, RESTART_HINT};

#[derive(Subcommand)]
pub enum DataAction {
    /// Export config, databases, and sessions to a .tar.gz archive.
    Export {
        /// Output file path (default: antre-backup-<timestamp>.tar.gz in current directory).
        #[arg(short, long)]
        output: Option<PathBuf>,
        /// Include session media files (audio, images). Can make archives large.
        #[arg(long, default_value_t = false)]
        include_media: bool,
        /// Include the managed Files library. Can make archives very large.
        #[arg(long, default_value_t = false)]
        include_files: bool,
        /// Leave every provider key and login out of the archive.
        #[arg(long, default_value_t = false)]
        no_provider_keys: bool,
    },
    /// Import data from a .tar.gz archive.
    Import {
        /// Path to the archive file.
        archive: PathBuf,
        /// Preview what would be imported without writing anything.
        #[arg(long, default_value_t = false)]
        dry_run: bool,
        /// Conflict strategy: skip (default) or overwrite.
        #[arg(long, default_value = "skip")]
        conflict: String,
        /// Emit structured JSON output.
        #[arg(long, default_value_t = false)]
        json: bool,
    },
    /// Inspect an archive and show its manifest without importing.
    Inspect {
        /// Path to the archive file.
        archive: PathBuf,
        /// Emit structured JSON output.
        #[arg(long, default_value_t = false)]
        json: bool,
    },
}

pub async fn handle_data(action: DataAction) -> anyhow::Result<()> {
    match action {
        DataAction::Export {
            output,
            include_media,
            include_files,
            no_provider_keys,
        } => handle_export(output, include_media, include_files, no_provider_keys).await,
        DataAction::Import {
            archive,
            dry_run,
            conflict,
            json,
        } => handle_import(archive, dry_run, &conflict, json).await,
        DataAction::Inspect { archive, json } => handle_inspect(archive, json),
    }
}

async fn handle_export(
    output: Option<PathBuf>,
    include_media: bool,
    include_files: bool,
    no_provider_keys: bool,
) -> anyhow::Result<()> {
    let config_dir =
        antre_config::config_dir().ok_or_else(|| anyhow::anyhow!("config directory not set"))?;
    let data_dir = antre_config::data_dir();

    let config = antre_config::discover_and_load();
    let opts = ExportOptions {
        include_provider_keys: !no_provider_keys,
        provider_variables: antre_gateway::provider_setup::provider_variable_names()
            .into_iter()
            .map(str::to_owned)
            .collect(),
        vault: Accounts::read(&data_dir, &config).await?.vault,
        include_media,
        include_files,
    };

    let output_path = output.unwrap_or_else(|| {
        let now = time::OffsetDateTime::now_utc();
        PathBuf::from(format!(
            "antre-backup-{:04}{:02}{:02}-{:02}{:02}{:02}.tar.gz",
            now.year(),
            now.month() as u8,
            now.day(),
            now.hour(),
            now.minute(),
            now.second(),
        ))
    });

    let manifest = write_archive(&output_path, &config_dir, &data_dir, &opts).await?;

    println!("Export complete: {}", output_path.display());
    println!("  Config files: {}", manifest.inventory.config_files.len());
    println!(
        "  Workspace files: {}",
        manifest.inventory.workspace_files.len()
    );
    println!("  Sessions: {}", manifest.inventory.session_count());
    if include_media {
        println!("  Media files: {}", manifest.inventory.media_count());
    }
    if include_files {
        println!(
            "  Managed Files: {} files, {} bytes",
            manifest.inventory.managed_files.files.len(),
            manifest.inventory.managed_files.total_bytes
        );
    }
    println!("  antre.db: {}", manifest.inventory.has_antre_db);
    println!("  memory.db: {}", manifest.inventory.has_memory_db);
    print_warnings(&manifest.warnings);
    if !no_provider_keys {
        println!("This archive holds provider keys in clear: keep it in a safe place.");
    }

    Ok(())
}

/// Export to `output`, which is replaced only once the archive is complete:
/// what was there may be the last good backup.
async fn write_archive(
    output: &Path,
    config_dir: &Path,
    data_dir: &Path,
    opts: &ExportOptions,
) -> anyhow::Result<ExportManifest> {
    let directory = output
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    // Readable by its owner only, and deleted when dropped.
    let archive = tempfile::Builder::new()
        .prefix(".antre-backup-")
        .tempfile_in(directory)
        .with_context(|| format!("cannot write in {}", directory.display()))?;
    let manifest =
        antre_portable::export_archive(config_dir, data_dir, opts, archive.as_file()).await?;
    archive.as_file().sync_all()?;
    archive
        .persist(output)
        .with_context(|| format!("cannot write {}", output.display()))?;
    Ok(manifest)
}

fn print_warnings(warnings: &[String]) {
    if !warnings.is_empty() {
        println!("Warnings:");
        for warning in warnings {
            println!("  {warning}");
        }
    }
}

async fn handle_import(
    archive: PathBuf,
    dry_run: bool,
    conflict: &str,
    json: bool,
) -> anyhow::Result<()> {
    let config_dir =
        antre_config::config_dir().ok_or_else(|| anyhow::anyhow!("config directory not set"))?;
    let data_dir = antre_config::data_dir();

    let conflict_strategy = match conflict {
        "skip" => antre_portable::ConflictStrategy::Skip,
        "overwrite" => antre_portable::ConflictStrategy::Overwrite,
        other => anyhow::bail!("unknown conflict strategy: {other} (use 'skip' or 'overwrite')"),
    };

    let opts = antre_portable::ImportOptions {
        conflict: conflict_strategy,
        dry_run,
    };

    let file = std::fs::File::open(&archive)?;
    let mut result = antre_portable::import_archive(&config_dir, &data_dir, &opts, file).await?;
    if !dry_run {
        let config = antre_config::discover_and_load();
        let store = Accounts::open(&data_dir, &config).await?.store;
        result
            .warnings
            .extend(antre_portable::settle_accounts(&store, &config_dir, &config.providers).await);
    }

    if json {
        println!("{}", serde_json::to_string_pretty(&result)?);
        return Ok(());
    }

    if dry_run {
        println!("Dry run — no changes written.");
    }

    println!("Imported: {}", result.imported.len());
    for item in &result.imported {
        println!("  [{}] {} — {}", item.category, item.path, item.action);
    }

    if !result.skipped.is_empty() {
        println!("Skipped: {}", result.skipped.len());
        for item in &result.skipped {
            println!("  [{}] {} — {}", item.category, item.path, item.action);
        }
    }

    print_warnings(&result.warnings);
    if !dry_run {
        println!("{RESTART_HINT}");
    }

    Ok(())
}

fn handle_inspect(archive: PathBuf, json: bool) -> anyhow::Result<()> {
    let file = std::fs::File::open(&archive)?;
    let manifest = antre_portable::inspect_archive(file)?;

    if json {
        println!("{}", serde_json::to_string_pretty(&manifest)?);
        return Ok(());
    }

    println!("Archive format version: {}", manifest.format_version);
    println!("Antre version: {}", manifest.antre_version);
    println!("Created: {}", manifest.created_at);
    println!("Contents:");
    println!("  Config files: {}", manifest.inventory.config_files.len());
    for f in &manifest.inventory.config_files {
        println!("    {f}");
    }
    println!(
        "  Workspace files: {}",
        manifest.inventory.workspace_files.len()
    );
    for f in &manifest.inventory.workspace_files {
        println!("    {f}");
    }
    println!("  antre.db: {}", manifest.inventory.has_antre_db);
    println!("  memory.db: {}", manifest.inventory.has_memory_db);
    println!("  Sessions: {}", manifest.inventory.session_count());
    println!("  Media files: {}", manifest.inventory.media_count());

    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn names(directory: &Path) -> Vec<String> {
        std::fs::read_dir(directory)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect()
    }

    #[tokio::test]
    async fn only_a_complete_export_replaces_the_previous_archive() {
        let instance = tempfile::tempdir().unwrap();
        let backups = tempfile::tempdir().unwrap();
        let output = backups.path().join("backup.tar.gz");
        std::fs::write(&output, b"the last good backup").unwrap();

        // Without the names of the variables, keys cannot be left out.
        let refused = ExportOptions {
            include_provider_keys: false,
            ..ExportOptions::default()
        };
        write_archive(&output, instance.path(), instance.path(), &refused)
            .await
            .unwrap_err();
        assert_eq!(std::fs::read(&output).unwrap(), b"the last good backup");
        assert_eq!(names(backups.path()), ["backup.tar.gz"]);

        write_archive(
            &output,
            instance.path(),
            instance.path(),
            &ExportOptions::default(),
        )
        .await
        .unwrap();
        antre_portable::inspect_archive(std::fs::File::open(&output).unwrap()).unwrap();
        assert_eq!(names(backups.path()), ["backup.tar.gz"]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&output).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }
}
