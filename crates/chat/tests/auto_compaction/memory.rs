//! A memory runtime that stores nothing: the tests count the silent turns.

use std::path::Path;

use {
    antre_agents::memory_writer::{MemoryWriteResult, MemoryWriter},
    antre_memory::{
        config::CitationMode,
        error::Result,
        manager::{MemoryStatus, SyncReport},
        runtime::MemoryRuntime,
        schema::ChunkRow,
        search::SearchResult,
    },
    async_trait::async_trait,
};

pub struct FakeMemory;

#[async_trait]
impl MemoryWriter for FakeMemory {
    async fn write_memory(
        &self,
        _file: &str,
        _content: &str,
        _append: bool,
    ) -> anyhow::Result<MemoryWriteResult> {
        anyhow::bail!("the fake memory stores nothing")
    }
}

#[async_trait]
impl MemoryRuntime for FakeMemory {
    fn backend_name(&self) -> &'static str {
        "fake"
    }

    fn data_dir(&self) -> Option<&Path> {
        None
    }

    fn has_embeddings(&self) -> bool {
        false
    }

    fn citation_mode(&self) -> CitationMode {
        CitationMode::default()
    }

    fn llm_reranking_enabled(&self) -> bool {
        false
    }

    async fn sync(&self) -> Result<SyncReport> {
        Ok(SyncReport::default())
    }

    async fn sync_path(&self, _path: &Path) -> Result<bool> {
        Ok(false)
    }

    async fn remove_path(&self, _path: &Path) -> Result<bool> {
        Ok(false)
    }

    async fn search(&self, _query: &str, _limit: usize) -> Result<Vec<SearchResult>> {
        Ok(Vec::new())
    }

    async fn get_chunk(&self, _id: &str) -> Result<Option<ChunkRow>> {
        Ok(None)
    }

    async fn status(&self) -> Result<MemoryStatus> {
        Ok(MemoryStatus {
            total_files: 0,
            total_chunks: 0,
            embedding_model: String::new(),
            db_size_bytes: 0,
            backend_type: "fake".into(),
            hnsw_percent: None,
        })
    }
}
