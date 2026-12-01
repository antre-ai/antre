//! A check every tool call passes before it runs, set on the registry by the
//! host. Registries cloned for sub-agents keep it, so a sub-agent cannot step
//! around it.

use std::sync::Arc;

use {anyhow::Result, async_trait::async_trait, serde_json::Value};

use crate::tool_registry::AgentTool;

/// What the gate decided about a call.
#[derive(Debug, Clone, PartialEq)]
pub enum GateDecision {
    /// Run the call with these parameters.
    Allow(Value),
    /// Refuse the call; the reason goes back to the model.
    Deny(String),
}

#[async_trait]
pub trait ToolGate: Send + Sync {
    /// Decide whether `tool` may run with `params`. May wait, for example
    /// on the user's approval.
    async fn check(&self, tool: &str, params: Value) -> GateDecision;
}

/// A tool whose calls go through a gate first.
pub(crate) struct GatedTool {
    pub(crate) inner: Arc<dyn AgentTool>,
    pub(crate) gate: Arc<dyn ToolGate>,
}

#[async_trait]
impl AgentTool for GatedTool {
    fn name(&self) -> &str {
        self.inner.name()
    }

    fn description(&self) -> &str {
        self.inner.description()
    }

    fn parameters_schema(&self) -> Value {
        self.inner.parameters_schema()
    }

    async fn warmup(&self) -> Result<()> {
        self.inner.warmup().await
    }

    async fn execute(&self, params: Value) -> Result<Value> {
        match self.gate.check(self.inner.name(), params).await {
            GateDecision::Allow(params) => self.inner.execute(params).await,
            GateDecision::Deny(reason) => Err(anyhow::anyhow!(reason)),
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {
        super::*,
        crate::tool_registry::ToolRegistry,
        serde_json::json,
        std::sync::atomic::{AtomicUsize, Ordering},
    };

    struct Echo;

    #[async_trait]
    impl AgentTool for Echo {
        fn name(&self) -> &str {
            "echo"
        }

        fn description(&self) -> &str {
            "echo"
        }

        fn parameters_schema(&self) -> Value {
            json!({ "type": "object" })
        }

        async fn execute(&self, params: Value) -> Result<Value> {
            Ok(params)
        }
    }

    struct OnlyEcho {
        calls: AtomicUsize,
    }

    #[async_trait]
    impl ToolGate for OnlyEcho {
        async fn check(&self, tool: &str, mut params: Value) -> GateDecision {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if params.get("deny").is_some() {
                return GateDecision::Deny(format!("{tool} refused"));
            }
            params["_checked"] = json!(true);
            GateDecision::Allow(params)
        }
    }

    #[tokio::test]
    async fn calls_go_through_the_gate_in_clones_too() {
        let gate = Arc::new(OnlyEcho {
            calls: AtomicUsize::new(0),
        });
        let mut registry = ToolRegistry::new();
        registry.register(Box::new(Echo));
        registry.set_gate(gate.clone());

        let tool = registry.get("echo").unwrap();
        assert_eq!(tool.name(), "echo");
        let out = tool.execute(json!({ "x": 1 })).await.unwrap();
        assert_eq!(out["_checked"], true);
        let denied = tool.execute(json!({ "deny": true })).await.unwrap_err();
        assert_eq!(denied.to_string(), "echo refused");

        let clone = registry.clone_without(&["other"]);
        clone.get("echo").unwrap().execute(json!({})).await.unwrap();
        assert_eq!(gate.calls.load(Ordering::SeqCst), 3);
    }
}
