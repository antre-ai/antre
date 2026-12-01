#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    super::*,
    crate::types::{AcpPermissionHandler, AcpPermissionRequest},
};

struct AllowFirstPermissionHandler;

#[async_trait]
impl AcpPermissionHandler for AllowFirstPermissionHandler {
    async fn select_option(&self, request: AcpPermissionRequest) -> anyhow::Result<Option<String>> {
        Ok(request.options.first().map(|option| option.id.clone()))
    }
}

fn test_client() -> (AcpClient, Arc<Mutex<AcpClientState>>) {
    let state = Arc::new(Mutex::new(AcpClientState::default()));
    let client = AcpClient::new(Arc::clone(&state), Some("main".to_string()), None);
    client.set_session_id("session-1".to_string());
    (client, state)
}

#[test]
fn transport_can_target_named_acp_kind() {
    let transport = AcpTransport::for_kind(
        AgentTransportKind::AcpCopilot,
        "ACP: Copilot",
        "copilot".to_string(),
    );

    assert_eq!(transport.name(), "ACP: Copilot");
    assert_eq!(transport.supported_kinds(), &[
        AgentTransportKind::AcpCopilot
    ]);
}

#[test]
fn transport_can_store_default_args() {
    let transport = AcpTransport::for_kind(
        AgentTransportKind::AcpOpencode,
        "ACP: opencode",
        "opencode".to_string(),
    )
    .with_default_args(vec!["acp".to_string()]);

    assert_eq!(transport.default_args, ["acp"]);
}

#[test]
fn transport_default_args_respect_explicit_empty_config() {
    let transport = AcpTransport::for_kind(
        AgentTransportKind::AcpOpencode,
        "ACP: opencode",
        "opencode".to_string(),
    )
    .with_default_args(vec!["acp".to_string()]);

    let absent_args = ExternalAgentSpec::new(AgentTransportKind::AcpOpencode);
    assert_eq!(transport.spec_with_default_args(&absent_args).args, ["acp"]);

    let mut explicit_empty_args = ExternalAgentSpec::new(AgentTransportKind::AcpOpencode);
    explicit_empty_args.args_configured = true;
    assert!(
        transport
            .spec_with_default_args(&explicit_empty_args)
            .args
            .is_empty()
    );
}

async fn notify(client: &AcpClient, update: acp::SessionUpdate) {
    client
        .session_notification(acp::SessionNotification::new("session-1", update))
        .await
        .expect("notification");
}

fn drain(rx: &mut mpsc::UnboundedReceiver<ExternalAgentEvent>) -> Vec<ExternalAgentEvent> {
    std::iter::from_fn(|| rx.try_recv().ok()).collect()
}

#[tokio::test]
async fn session_notifications_stream_while_the_turn_runs() {
    let (client, _state) = test_client();
    let (tx, mut rx) = mpsc::unbounded_channel();
    client.begin_turn(tx);
    notify(
        &client,
        acp::SessionUpdate::AgentMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
            "hello",
        ))),
    )
    .await;
    assert!(matches!(
        drain(&mut rx).as_slice(),
        [ExternalAgentEvent::TextDelta(text)] if text == "hello"
    ));
    notify(
        &client,
        acp::SessionUpdate::AgentThoughtChunk(acp::ContentChunk::new(acp::ContentBlock::from(
            "thinking",
        ))),
    )
    .await;
    assert!(matches!(
        drain(&mut rx).as_slice(),
        [ExternalAgentEvent::ThinkingDelta(text)] if text == "thinking"
    ));
    client.end_turn();
    notify(
        &client,
        acp::SessionUpdate::AgentMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
            "late",
        ))),
    )
    .await;
    assert!(rx.recv().await.is_none(), "the stream ends with the turn");
}

#[tokio::test]
async fn tool_calls_end_with_their_final_diff() {
    let (client, _state) = test_client();
    let (tx, mut rx) = mpsc::unbounded_channel();
    client.begin_turn(tx);
    notify(
        &client,
        acp::SessionUpdate::ToolCall(
            acp::ToolCall::new("tool-1", "Edit a.rs").kind(acp::ToolKind::Edit),
        ),
    )
    .await;
    notify(
        &client,
        acp::SessionUpdate::ToolCallUpdate(acp::ToolCallUpdate::new(
            "tool-1",
            acp::ToolCallUpdateFields::new()
                .status(acp::ToolCallStatus::Completed)
                .content(vec![acp::ToolCallContent::Diff(
                    acp::Diff::new("a.rs", "new\n").old_text("old\n"),
                )]),
        )),
    )
    .await;
    let events = drain(&mut rx);
    assert!(matches!(
        &events[0],
        ExternalAgentEvent::ToolCallStart { id, name, .. } if id == "tool-1" && name == "Edit"
    ));
    let ExternalAgentEvent::ToolCallEnd {
        name,
        success,
        arguments,
        ..
    } = &events[1]
    else {
        panic!("expected a tool end, got {events:?}");
    };
    assert_eq!(name, "Edit");
    assert!(success);
    assert_eq!(
        arguments.as_ref().expect("arguments")["new_string"],
        "new\n"
    );
}

#[tokio::test]
async fn plans_reach_the_turn() {
    let (client, _state) = test_client();
    let (tx, mut rx) = mpsc::unbounded_channel();
    client.begin_turn(tx);
    notify(
        &client,
        acp::SessionUpdate::Plan(acp::Plan::new(vec![acp::PlanEntry::new(
            "Write tests",
            acp::PlanEntryPriority::Medium,
            acp::PlanEntryStatus::Pending,
        )])),
    )
    .await;
    assert!(matches!(
        drain(&mut rx).as_slice(),
        [ExternalAgentEvent::Plan(entries)] if entries[0].content == "Write tests"
    ));
}

#[tokio::test]
async fn a_replayed_session_becomes_history_not_live_events() {
    let (client, _state) = test_client();
    let (tx, mut rx) = mpsc::unbounded_channel();
    client.begin_turn(tx);
    client.begin_replay();
    notify(
        &client,
        acp::SessionUpdate::UserMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
            "fix the bug",
        ))),
    )
    .await;
    notify(
        &client,
        acp::SessionUpdate::AgentMessageChunk(acp::ContentChunk::new(acp::ContentBlock::from(
            "done",
        ))),
    )
    .await;
    let turns = client.take_replay();
    assert_eq!(turns.len(), 2);
    assert_eq!(turns[0].role, "user");
    assert_eq!(turns[1].content, "done");
    assert!(drain(&mut rx).is_empty());
}

#[test]
fn stop_reasons_end_the_turn() {
    assert!(matches!(
        stop_reason_event(acp::StopReason::EndTurn),
        ExternalAgentEvent::Done { usage: None }
    ));
    assert!(matches!(
        stop_reason_event(acp::StopReason::Cancelled),
        ExternalAgentEvent::Error(message) if message == "ACP turn cancelled"
    ));
}

#[test]
fn slice_lines_honors_one_based_line_and_limit() {
    assert_eq!(
        slice_lines("one\ntwo\nthree\nfour", Some(2), Some(2)),
        "two\nthree"
    );
    assert_eq!(slice_lines("one\ntwo", None, Some(1)), "one");
    assert_eq!(slice_lines("one\ntwo", Some(10), Some(2)), "");
}

#[tokio::test]
async fn permission_handler_selects_acp_option() {
    let state = Arc::new(Mutex::new(AcpClientState::default()));
    let client = AcpClient::new(
        Arc::clone(&state),
        Some("main".to_string()),
        Some(Arc::new(AllowFirstPermissionHandler)),
    );
    let response = client
        .request_permission(acp::RequestPermissionRequest::new(
            "session-1",
            acp::ToolCallUpdate::new(
                "tool-1",
                acp::ToolCallUpdateFields::new().title("run tool".to_string()),
            ),
            vec![acp::PermissionOption::new(
                "allow-once",
                "Allow once",
                acp::PermissionOptionKind::AllowOnce,
            )],
        ))
        .await
        .expect("permission response");

    assert!(matches!(
        response.outcome,
        acp::RequestPermissionOutcome::Selected(outcome) if outcome.option_id.to_string() == "allow-once"
    ));
}

#[test]
fn permission_requests_describe_the_tracked_call() {
    let (client, _state) = test_client();
    let (tx, _rx) = mpsc::unbounded_channel();
    client.begin_turn(tx);
    client.track_tool_call(
        &acp::ToolCall::new("tool-9", "Run build")
            .kind(acp::ToolKind::Execute)
            .raw_input(serde_json::json!({ "command": "make" })),
    );
    let description = client.permission_description(&acp::ToolCallUpdate::new(
        "tool-9",
        acp::ToolCallUpdateFields::new(),
    ));
    assert_eq!(description, "Run build: make");
}

#[tokio::test]
async fn a_turn_runs_against_antres_own_acp_server() {
    let (client_io, agent_io) = tokio::io::duplex(64 * 1024);
    let (agent_read, agent_write) = tokio::io::split(agent_io);
    let server = tokio::spawn(antre_acp::serve(
        Arc::new(antre_acp::EchoBackend::new()),
        agent_read,
        agent_write,
    ));
    let (client_read, client_write) = tokio::io::split(client_io);
    let client = Arc::new(AcpClient::new(
        Arc::new(Mutex::new(AcpClientState::default())),
        None,
        None,
    ));
    let mut spec = ExternalAgentSpec::new(AgentTransportKind::Acp);
    spec.working_dir = Some(std::env::temp_dir());
    let (tx, mut rx) = mpsc::unbounded_channel();

    let (session_id, stop_reason) = with_connection(
        client_read,
        client_write,
        Arc::clone(&client),
        async |cx, capabilities| {
            let started = open_session(cx, &client, &capabilities, &spec).await?;
            client.begin_turn(tx);
            let response = cx
                .send_request(acp::PromptRequest::new(started.session_id.clone(), vec![
                    acp::ContentBlock::from("hello from the client"),
                ]))
                .block_task()
                .await
                .map_err(acp_error_to_anyhow)?;
            client.end_turn();
            Ok((started.session_id, response.stop_reason))
        },
    )
    .await
    .expect("turn");

    assert!(session_id.starts_with("acp:"), "{session_id}");
    assert_eq!(stop_reason, acp::StopReason::EndTurn);
    let events = drain(&mut rx);
    let text: String = events
        .iter()
        .filter_map(|event| match event {
            ExternalAgentEvent::TextDelta(text) => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(text, "hello from the client");
    assert!(
        events
            .iter()
            .any(|event| matches!(event, ExternalAgentEvent::ThinkingDelta(_)))
    );
    tokio::time::timeout(Duration::from_secs(5), server)
        .await
        .expect("server stops once the client is gone")
        .expect("server task")
        .expect("server result");
}

#[tokio::test]
async fn terminal_methods_capture_command_output() {
    let (client, _state) = test_client();
    let response = client
        .create_terminal(
            acp::CreateTerminalRequest::new("session-1", "/bin/sh")
                .args(vec!["-c".to_string(), "printf hello".to_string()]),
        )
        .await
        .expect("create terminal");
    let output = client
        .terminal_output(acp::TerminalOutputRequest::new(
            "session-1",
            response.terminal_id.clone(),
        ))
        .await
        .expect("terminal output");

    assert_eq!(output.output, "hello");
    assert_eq!(
        output.exit_status.and_then(|status| status.exit_code),
        Some(0)
    );

    client
        .release_terminal(acp::ReleaseTerminalRequest::new(
            "session-1",
            response.terminal_id,
        ))
        .await
        .expect("release terminal");
}
