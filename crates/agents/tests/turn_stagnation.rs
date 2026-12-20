//! The no-progress guard in a whole run, with a cap on automatic continuations
//! raised above its window. A test binary of its own: the config is read from
//! one directory per process.

use std::{
    pin::Pin,
    sync::{
        Arc, OnceLock,
        atomic::{AtomicUsize, Ordering},
    },
};

use {
    antre_agents::{
        model::{
            ChatMessage, CompletionResponse, LlmProvider, StreamEvent, ToolCall, Usage, UserContent,
        },
        runner::{run_agent_loop, run_agent_loop_streaming},
        tool_registry::{AgentTool, ToolRegistry},
    },
    anyhow::Result,
    async_trait::async_trait,
    serde_json::{Value, json},
    tokio_stream::Stream,
};

const WINDOW: usize = 5;
const MAX_AUTO_CONTINUES: usize = 12;

/// Under the length of a substantive answer, so the runner asks to go on.
const STATUS: &str = "Still waiting on both jobs.";
const REPORTS: [&str; 4] = [
    "Schema read.",
    "Now porting the queries",
    "Two callers left",
    "Docs: done, tests next",
];

static CONFIG_DIR: OnceLock<tempfile::TempDir> = OnceLock::new();

fn use_raised_cap() {
    CONFIG_DIR.get_or_init(|| {
        let dir = match tempfile::tempdir() {
            Ok(dir) => dir,
            Err(error) => panic!("no temporary directory: {error}"),
        };
        let config = format!(
            "[tools]\nagent_max_auto_continues = {MAX_AUTO_CONTINUES}\n\
             agent_auto_continue_min_tool_calls = 1\nagent_turn_stagnation_window = {WINDOW}\n"
        );
        if let Err(error) = std::fs::write(dir.path().join("antre.toml"), config) {
            panic!("the config was not written: {error}");
        }
        antre_config::set_config_dir(dir.path().to_path_buf());
        dir
    });
}

#[derive(Clone, Copy)]
enum Script {
    /// One tool call, then the same status for ever.
    Repeats,
    /// One tool call, then a new report each time.
    Reports,
    /// The same status, with a tool call after every third one.
    Works,
}

struct ScriptedProvider {
    script: Script,
    calls: AtomicUsize,
}

enum Turn {
    Tool,
    Text(&'static str),
}

impl ScriptedProvider {
    fn new(script: Script) -> Arc<Self> {
        use_raised_cap();
        Arc::new(Self {
            script,
            calls: AtomicUsize::new(0),
        })
    }

    fn next(&self) -> (usize, Turn) {
        let call = self.calls.fetch_add(1, Ordering::SeqCst);
        let turn = match self.script {
            _ if call == 0 => Turn::Tool,
            Script::Repeats => Turn::Text(STATUS),
            Script::Reports => Turn::Text(REPORTS[call % REPORTS.len()]),
            Script::Works if call.is_multiple_of(4) => Turn::Tool,
            Script::Works => Turn::Text(STATUS),
        };
        (call, turn)
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

#[async_trait]
impl LlmProvider for ScriptedProvider {
    fn name(&self) -> &str {
        "mock"
    }

    fn id(&self) -> &str {
        "mock-model"
    }

    fn supports_tools(&self) -> bool {
        true
    }

    async fn complete(
        &self,
        _messages: &[ChatMessage],
        _tools: &[Value],
    ) -> Result<CompletionResponse> {
        let (call, turn) = self.next();
        let (text, tool_calls) = match turn {
            Turn::Text(text) => (Some(text.to_string()), Vec::new()),
            Turn::Tool => (None, vec![ToolCall {
                id: format!("call_{call}"),
                name: "look".into(),
                arguments: json!({ "step": call }),
                argument_diagnostic: None,
                metadata: None,
            }]),
        };
        Ok(CompletionResponse {
            reasoning: None,
            text,
            tool_calls,
            usage: Usage::default(),
        })
    }

    fn stream(
        &self,
        _messages: Vec<ChatMessage>,
    ) -> Pin<Box<dyn Stream<Item = StreamEvent> + Send + '_>> {
        let (call, turn) = self.next();
        let mut events = match turn {
            Turn::Text(text) => vec![StreamEvent::Delta(text.into())],
            Turn::Tool => vec![
                StreamEvent::ToolCallStart {
                    id: format!("call_{call}"),
                    name: "look".into(),
                    index: 0,
                    metadata: None,
                },
                StreamEvent::ToolCallArgumentsDelta {
                    index: 0,
                    delta: json!({ "step": call }).to_string(),
                },
                StreamEvent::ToolCallComplete { index: 0 },
            ],
        };
        events.push(StreamEvent::Done(Usage::default()));
        Box::pin(tokio_stream::iter(events))
    }
}

struct LookTool;

#[async_trait]
impl AgentTool for LookTool {
    fn name(&self) -> &str {
        "look"
    }

    fn description(&self) -> &str {
        "Look at the jobs"
    }

    fn parameters_schema(&self) -> Value {
        json!({ "type": "object", "properties": { "step": { "type": "integer" } } })
    }

    async fn execute(&self, params: Value) -> Result<Value> {
        Ok(params)
    }
}

fn tools() -> ToolRegistry {
    let mut tools = ToolRegistry::new();
    tools.register(Box::new(LookTool));
    tools
}

async fn run(provider: &Arc<ScriptedProvider>) -> Result<String> {
    let provider = Arc::clone(provider) as Arc<dyn LlmProvider>;
    let go = UserContent::text("go");
    let result = run_agent_loop(provider, &tools(), "system", &go, None, None).await?;
    Ok(result.text)
}

async fn run_streaming(provider: &Arc<ScriptedProvider>) -> Result<String> {
    let provider = Arc::clone(provider) as Arc<dyn LlmProvider>;
    let go = UserContent::text("go");
    let result = run_agent_loop_streaming(
        provider,
        &tools(),
        "system",
        &go,
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .await?;
    Ok(result.text)
}

#[tokio::test]
async fn a_repeated_status_stops_the_continuations_at_the_window() -> Result<()> {
    let provider = ScriptedProvider::new(Script::Repeats);
    assert_eq!(run(&provider).await?, STATUS);
    assert_eq!(provider.calls(), 1 + WINDOW);

    let provider = ScriptedProvider::new(Script::Repeats);
    assert_eq!(run_streaming(&provider).await?, STATUS);
    assert_eq!(provider.calls(), 1 + WINDOW);
    Ok(())
}

#[tokio::test]
async fn different_reports_go_on_to_the_cap() -> Result<()> {
    let expected = 1 + 1 + MAX_AUTO_CONTINUES;
    let provider = ScriptedProvider::new(Script::Reports);
    run(&provider).await?;
    assert_eq!(provider.calls(), expected);

    let provider = ScriptedProvider::new(Script::Reports);
    run_streaming(&provider).await?;
    assert_eq!(provider.calls(), expected);
    Ok(())
}

#[tokio::test]
async fn tool_calls_between_equal_statuses_go_on_to_the_cap() -> Result<()> {
    // 13 statuses, with a tool call before each group of three.
    let expected = 1 + MAX_AUTO_CONTINUES + (1 + MAX_AUTO_CONTINUES).div_ceil(3);
    let provider = ScriptedProvider::new(Script::Works);
    run(&provider).await?;
    assert_eq!(provider.calls(), expected);

    let provider = ScriptedProvider::new(Script::Works);
    run_streaming(&provider).await?;
    assert_eq!(provider.calls(), expected);
    Ok(())
}
