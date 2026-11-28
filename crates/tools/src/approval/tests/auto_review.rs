use {super::*, std::sync::Mutex as StdMutex};

/// Answers with a fixed verdict and records what it was asked.
struct FixedReviewer {
    verdict: Option<ReviewVerdict>,
    seen: StdMutex<Vec<(ReviewKind, String, Option<String>)>>,
}

impl FixedReviewer {
    fn new(verdict: Option<ReviewVerdict>) -> Arc<Self> {
        Arc::new(Self {
            verdict,
            seen: StdMutex::new(Vec::new()),
        })
    }

    fn seen(&self) -> Vec<(ReviewKind, String, Option<String>)> {
        self.seen.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

#[async_trait::async_trait]
impl AutoReviewer for FixedReviewer {
    async fn review(&self, request: ReviewRequest<'_>) -> Option<ReviewVerdict> {
        self.seen.lock().unwrap_or_else(|e| e.into_inner()).push((
            request.kind,
            request.description.to_string(),
            request.session_key.map(str::to_string),
        ));
        self.verdict.clone()
    }
}

fn manager_with(reviewer: Arc<FixedReviewer>) -> ApprovalManager {
    let manager = ApprovalManager {
        timeout: Duration::from_millis(50),
        ..Default::default()
    };
    manager.set_auto_reviewer(reviewer);
    manager
}

#[tokio::test]
async fn without_a_reviewer_every_call_asks() {
    let manager = ApprovalManager::default();
    assert_eq!(
        manager
            .auto_review(ReviewKind::McpTool, "github.create_issue", Some("s"))
            .await,
        AutoOutcome::Ask { reason: None }
    );
}

#[tokio::test]
async fn an_allowed_call_runs_without_a_pending_request() {
    let reviewer = FixedReviewer::new(Some(ReviewVerdict::Allow));
    let manager = manager_with(reviewer.clone());
    let recorder = Arc::new(RecordingBroadcaster::default());
    let broadcaster: Arc<dyn ApprovalBroadcaster> = recorder.clone();

    let decision = manager
        .request_and_wait(
            ReviewKind::Command,
            "cargo test",
            Some("s1"),
            Some(&broadcaster),
        )
        .await;

    assert_eq!(decision, ApprovalDecision::Approved);
    assert!(manager.pending_requests().await.is_empty());
    assert!(recorder.pending.lock().await.is_empty());
    assert_eq!(reviewer.seen(), vec![(
        ReviewKind::Command,
        "cargo test".to_string(),
        Some("s1".to_string())
    )]);
}

#[tokio::test]
async fn a_flagged_call_asks_the_user_with_the_reason() {
    let reviewer = FixedReviewer::new(Some(ReviewVerdict::Ask {
        reason: "pushes to a remote".into(),
    }));
    let manager = manager_with(reviewer);
    let recorder = Arc::new(RecordingBroadcaster::default());
    let broadcaster: Arc<dyn ApprovalBroadcaster> = recorder.clone();

    let decision = manager
        .request_and_wait(
            ReviewKind::Command,
            "git push",
            Some("s1"),
            Some(&broadcaster),
        )
        .await;

    assert_eq!(decision, ApprovalDecision::Timeout);
    let announced = recorder.pending.lock().await;
    assert_eq!(announced.len(), 1);
    assert_eq!(announced[0].command, "git push");
    assert_eq!(announced[0].reason.as_deref(), Some("pushes to a remote"));
}

#[tokio::test]
async fn dangerous_commands_never_reach_the_reviewer() {
    let reviewer = FixedReviewer::new(Some(ReviewVerdict::Allow));
    let manager = manager_with(reviewer.clone());
    assert_eq!(
        manager
            .auto_review(ReviewKind::Command, "rm -rf /", Some("s1"))
            .await,
        AutoOutcome::Ask { reason: None }
    );
    assert!(reviewer.seen().is_empty());
}

#[tokio::test]
async fn a_session_without_auto_mode_asks_as_before() {
    let reviewer = FixedReviewer::new(None);
    let manager = manager_with(reviewer);
    assert_eq!(
        manager
            .auto_review(ReviewKind::FileChange, "write /repo/a.rs", Some("s1"))
            .await,
        AutoOutcome::Ask { reason: None }
    );
}

#[tokio::test]
async fn pending_requests_keep_the_reason_for_late_clients() {
    let manager = ApprovalManager::default();
    let _ = manager
        .create_request_with_reason("make deploy", Some("s1"), Some("deploys".into()))
        .await;
    let pending = manager.pending_requests().await;
    assert_eq!(pending[0].reason.as_deref(), Some("deploys"));
}
