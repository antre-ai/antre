//! What the web UI lists as a session's or project's artifacts: designs
//! with their recent versions and the exports made from them.

use {
    serde::{Deserialize, Serialize},
    sqlx::{FromRow, SqlitePool},
    time::OffsetDateTime,
};

use crate::{
    Design, DesignFilter, DesignId, DesignVersion, Error, ExportFormat, Result, events::CanvasEvent,
};

/// Versions returned per design.
pub const VERSIONS_PER_DESIGN: u32 = 50;
/// Export records kept (and returned) per design.
pub const EXPORTS_PER_DESIGN: i64 = 50;

/// One export made from a design.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRecord {
    pub id: i64,
    pub design_id: DesignId,
    pub version: u32,
    pub format: ExportFormat,
    pub created_at: i64,
}

/// A design and what was made from it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignArtifacts {
    pub design: Design,
    /// Newest first.
    pub versions: Vec<DesignVersion>,
    /// Newest first.
    pub exports: Vec<ExportRecord>,
}

/// Which designs to list. With a session, designs created in it and designs
/// it edited are both included.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ArtifactFilter {
    pub session_key: Option<String>,
    pub project_id: Option<String>,
    pub limit: Option<u32>,
}

#[derive(FromRow)]
struct ExportRow {
    id: i64,
    design_id: String,
    version: i64,
    format: String,
    created_at: i64,
}

impl TryFrom<ExportRow> for ExportRecord {
    type Error = Error;

    fn try_from(row: ExportRow) -> Result<Self> {
        Ok(Self {
            id: row.id,
            design_id: row.design_id.parse()?,
            version: u32::try_from(row.version)
                .map_err(|_| Error::message(format!("corrupt export version {}", row.version)))?,
            format: row.format.parse()?,
            created_at: row.created_at,
        })
    }
}

/// Export records in SQLite.
pub struct ExportStore {
    pool: SqlitePool,
}

impl ExportStore {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Record an export and drop the oldest records past
    /// [`EXPORTS_PER_DESIGN`].
    pub async fn insert(
        &self,
        id: &DesignId,
        version: u32,
        format: ExportFormat,
    ) -> Result<ExportRecord> {
        let now = OffsetDateTime::now_utc().unix_timestamp();
        let mut tx = self.pool.begin().await?;
        let row_id = sqlx::query(
            "INSERT INTO canvas_design_exports (design_id, version, format, created_at) \
             VALUES (?, ?, ?, ?)",
        )
        .bind(id.as_str())
        .bind(i64::from(version))
        .bind(format.label())
        .bind(now)
        .execute(&mut *tx)
        .await?
        .last_insert_rowid();
        sqlx::query(
            "DELETE FROM canvas_design_exports WHERE design_id = ?1 AND id NOT IN \
             (SELECT id FROM canvas_design_exports WHERE design_id = ?1 ORDER BY id DESC LIMIT ?2)",
        )
        .bind(id.as_str())
        .bind(EXPORTS_PER_DESIGN)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(ExportRecord {
            id: row_id,
            design_id: id.clone(),
            version,
            format,
            created_at: now,
        })
    }

    /// Exports of a design, newest first.
    pub async fn list(&self, id: &DesignId) -> Result<Vec<ExportRecord>> {
        let rows = sqlx::query_as::<_, ExportRow>(
            "SELECT * FROM canvas_design_exports WHERE design_id = ? ORDER BY id DESC LIMIT ?",
        )
        .bind(id.as_str())
        .bind(EXPORTS_PER_DESIGN)
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter().map(ExportRecord::try_from).collect()
    }
}

impl crate::CanvasService {
    /// Designs of a session (created or edited there) and/or a project, with
    /// their recent versions and exports.
    #[cfg_attr(feature = "tracing", tracing::instrument(skip(self)))]
    pub async fn artifacts(&self, filter: &ArtifactFilter) -> Result<Vec<DesignArtifacts>> {
        let designs = self
            .store()
            .list_with_edits(&DesignFilter {
                session_key: filter.session_key.clone(),
                project_id: filter.project_id.clone(),
                limit: filter.limit,
            })
            .await?;
        let mut listed = Vec::with_capacity(designs.len());
        for design in designs {
            let (versions, exports) = tokio::try_join!(
                self.store().versions(&design.id, VERSIONS_PER_DESIGN),
                self.export_store.list(&design.id),
            )?;
            listed.push(DesignArtifacts {
                design,
                versions,
                exports,
            });
        }
        Ok(listed)
    }

    /// Remember an export so it can be listed again; failures only log, the
    /// download itself already succeeded.
    pub(crate) async fn record_export(&self, id: &DesignId, version: u32, format: ExportFormat) {
        match self.export_store.insert(id, version, format).await {
            Ok(export) => self.emit(CanvasEvent::Exported {
                design_id: id.clone(),
                export,
            }),
            Err(error) => {
                #[cfg(feature = "tracing")]
                tracing::warn!(%error, "could not record design export");
                #[cfg(not(feature = "tracing"))]
                let _ = error;
            },
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        crate::store::{NewDesign, tests::test_pool},
    };

    #[tokio::test]
    async fn exports_are_kept_newest_first_and_capped() {
        let pool = test_pool().await;
        let designs = crate::DesignStore::new(pool.clone());
        let id = DesignId::generate();
        designs
            .insert(&id, NewDesign {
                title: "x".into(),
                ..NewDesign::default()
            })
            .await
            .unwrap();
        let store = ExportStore::new(pool);
        for version in 0..(EXPORTS_PER_DESIGN + 5) {
            let version = u32::try_from(version).unwrap();
            store.insert(&id, version, ExportFormat::Png).await.unwrap();
        }
        let listed = store.list(&id).await.unwrap();
        assert_eq!(listed.len(), usize::try_from(EXPORTS_PER_DESIGN).unwrap());
        assert_eq!(
            listed[0].version,
            u32::try_from(EXPORTS_PER_DESIGN + 4).unwrap()
        );
        assert_eq!(listed[0].format, ExportFormat::Png);
        let json = serde_json::to_value(&listed[0]).unwrap();
        assert_eq!(json["format"], "png");
        assert_eq!(json["designId"], id.as_str());
    }
}
