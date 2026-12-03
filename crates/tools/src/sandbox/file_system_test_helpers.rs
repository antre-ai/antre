//! Scripted sandbox backend for file-system tests.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    super::*,
    crate::{exec::ExecResult, sandbox::types::BuildImageResult},
    std::sync::Mutex,
};

pub struct MockSandbox {
    pub calls: Mutex<Vec<String>>,
    pub responses: Mutex<Vec<ExecResult>>,
}

impl MockSandbox {
    pub fn new(responses: Vec<ExecResult>) -> Arc<Self> {
        Arc::new(Self {
            calls: Mutex::new(Vec::new()),
            responses: Mutex::new(responses),
        })
    }

    pub fn last_command(&self) -> Option<String> {
        self.calls.lock().unwrap().last().cloned()
    }
}

#[async_trait]
impl Sandbox for MockSandbox {
    fn backend_name(&self) -> &'static str {
        "mock"
    }

    fn is_real(&self) -> bool {
        true
    }

    fn provides_fs_isolation(&self) -> bool {
        true
    }

    async fn ensure_ready(&self, _id: &SandboxId, _image_override: Option<&str>) -> Result<()> {
        Ok(())
    }

    async fn exec(&self, _id: &SandboxId, command: &str, _opts: &ExecOpts) -> Result<ExecResult> {
        self.calls.lock().unwrap().push(command.to_string());
        let mut responses = self.responses.lock().unwrap();
        if responses.is_empty() {
            Ok(ExecResult {
                stdout: String::new(),
                stderr: String::new(),
                exit_code: 0,
            })
        } else {
            Ok(responses.remove(0))
        }
    }

    async fn cleanup(&self, _id: &SandboxId) -> Result<()> {
        Ok(())
    }

    async fn build_image(
        &self,
        _base: &str,
        _packages: &[String],
    ) -> Result<Option<BuildImageResult>> {
        Ok(None)
    }
}
