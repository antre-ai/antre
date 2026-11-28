//! Pass-through backend used when sandboxing is disabled.

use {
    super::{
        file_system::{
            SandboxListFilesResult, SandboxReadResult, native_host_list_files,
            native_host_read_file, native_host_write_file,
        },
        types::{Sandbox, SandboxId},
    },
    crate::{
        error::Result,
        exec::{ExecOpts, ExecResult},
    },
    async_trait::async_trait,
};

/// No-op sandbox that passes through to direct execution.
pub struct NoSandbox;

#[async_trait]
impl Sandbox for NoSandbox {
    fn backend_name(&self) -> &'static str {
        "none"
    }

    fn is_real(&self) -> bool {
        false
    }

    fn provides_fs_isolation(&self) -> bool {
        false
    }

    async fn ensure_ready(&self, _id: &SandboxId, _image_override: Option<&str>) -> Result<()> {
        Ok(())
    }

    async fn exec(&self, _id: &SandboxId, command: &str, opts: &ExecOpts) -> Result<ExecResult> {
        crate::exec::exec_command(command, opts).await
    }

    async fn read_file(
        &self,
        _id: &SandboxId,
        file_path: &str,
        max_bytes: u64,
    ) -> Result<SandboxReadResult> {
        native_host_read_file(file_path, max_bytes).await
    }

    async fn write_file(
        &self,
        _id: &SandboxId,
        file_path: &str,
        content: &[u8],
    ) -> Result<Option<serde_json::Value>> {
        native_host_write_file(file_path, content).await
    }

    async fn list_files(&self, _id: &SandboxId, root: &str) -> Result<SandboxListFilesResult> {
        native_host_list_files(root).await
    }

    async fn cleanup(&self, _id: &SandboxId) -> Result<()> {
        Ok(())
    }
}
