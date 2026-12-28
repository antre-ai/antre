use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;

/// Answers every question the same way and counts them.
struct Fixed {
    answer: SiteAnswer,
    asked: AtomicUsize,
    delay: Duration,
    remembered: Vec<String>,
}

impl Fixed {
    fn new(answer: SiteAnswer) -> Self {
        Self {
            answer,
            asked: AtomicUsize::new(0),
            delay: Duration::ZERO,
            remembered: Vec::new(),
        }
    }

    fn asked(&self) -> usize {
        self.asked.load(Ordering::SeqCst)
    }
}

#[async_trait]
impl SitePrompter for Fixed {
    async fn decide(&self, _session: &str, _domain: &str, _port: u16) -> SiteAnswer {
        self.asked.fetch_add(1, Ordering::SeqCst);
        tokio::time::sleep(self.delay).await;
        self.answer
    }

    async fn remembered(&self, _session: &str) -> Vec<String> {
        self.remembered.clone()
    }
}

fn manager(prompter: Option<Arc<Fixed>>) -> DomainApprovalManager {
    let manager = DomainApprovalManager::new(&["github.com".into()], Duration::from_secs(5));
    if let Some(prompter) = prompter {
        manager.set_prompter(prompter);
    }
    manager
}

#[tokio::test]
async fn listed_sites_pass_for_everyone() {
    let mgr = manager(None);
    for session in [None, Some("session:a")] {
        assert_eq!(
            mgr.decide(session, "GitHub.com", 443).await,
            Verdict::Allow(ApprovalSource::Config)
        );
    }
}

#[tokio::test]
async fn an_empty_list_is_audit_only() {
    let mgr = DomainApprovalManager::new(&[], Duration::from_secs(5));
    assert_eq!(
        mgr.decide(None, "anything.example", 443).await,
        Verdict::Allow(ApprovalSource::Config)
    );
}

#[tokio::test]
async fn a_request_from_no_session_is_never_put_to_anyone() {
    let prompter = Arc::new(Fixed::new(SiteAnswer::Always));
    let mgr = manager(Some(prompter.clone()));
    assert_eq!(
        mgr.decide(None, "example.com", 443).await,
        Verdict::Unattributed
    );
    assert_eq!(prompter.asked(), 0);
}

#[tokio::test]
async fn without_a_prompter_other_sites_are_refused() {
    let mgr = manager(None);
    assert_eq!(
        mgr.decide(Some("session:a"), "example.com", 443).await,
        Verdict::Deny
    );
}

#[tokio::test]
async fn always_allows_the_site_for_that_session_only() {
    let prompter = Arc::new(Fixed::new(SiteAnswer::Always));
    let mgr = manager(Some(prompter.clone()));
    assert_eq!(
        mgr.decide(Some("session:a"), "example.com", 443).await,
        Verdict::Allow(ApprovalSource::UserPrompt)
    );
    assert_eq!(
        mgr.decide(Some("session:a"), "EXAMPLE.com", 443).await,
        Verdict::Allow(ApprovalSource::Session)
    );
    assert_eq!(prompter.asked(), 1);
    // Another session is asked for itself.
    mgr.decide(Some("session:b"), "example.com", 443).await;
    assert_eq!(prompter.asked(), 2);
}

#[tokio::test]
async fn once_lasts_a_while_for_that_session() {
    let prompter = Arc::new(Fixed::new(SiteAnswer::Once));
    let mgr = manager(Some(prompter.clone()));
    mgr.decide(Some("session:a"), "example.com", 443).await;
    assert_eq!(
        mgr.decide(Some("session:a"), "example.com", 443).await,
        Verdict::Allow(ApprovalSource::Session)
    );
    assert_eq!(prompter.asked(), 1);
    assert!(
        !mgr.list_trusted_domains("session:a")
            .await
            .contains(&"example.com".to_string()),
        "once is not remembered as always"
    );
}

#[tokio::test]
async fn refusals_and_timeouts_ask_again_next_time() {
    for (answer, verdict) in [
        (SiteAnswer::Denied, Verdict::Deny),
        (SiteAnswer::Timeout, Verdict::Timeout),
    ] {
        let prompter = Arc::new(Fixed::new(answer));
        let mgr = manager(Some(prompter.clone()));
        assert_eq!(
            mgr.decide(Some("session:a"), "example.com", 443).await,
            verdict
        );
        mgr.decide(Some("session:a"), "example.com", 443).await;
        assert_eq!(prompter.asked(), 2);
    }
}

#[tokio::test]
async fn a_slow_prompter_times_out() {
    let prompter = Arc::new(Fixed {
        delay: Duration::from_secs(60),
        ..Fixed::new(SiteAnswer::Always)
    });
    let mgr = DomainApprovalManager::new(&["github.com".into()], Duration::from_millis(20));
    mgr.set_prompter(prompter);
    assert_eq!(
        mgr.decide(Some("session:a"), "example.com", 443).await,
        Verdict::Timeout
    );
}

#[tokio::test]
async fn concurrent_requests_for_one_site_ask_once() {
    let prompter = Arc::new(Fixed {
        delay: Duration::from_millis(50),
        ..Fixed::new(SiteAnswer::Denied)
    });
    let mgr = Arc::new(manager(Some(prompter.clone())));
    let requests: Vec<_> = (0..5)
        .map(|_| {
            let mgr = Arc::clone(&mgr);
            tokio::spawn(async move { mgr.decide(Some("session:a"), "example.com", 443).await })
        })
        .collect();
    for request in requests {
        assert_eq!(request.await.unwrap(), Verdict::Deny);
    }
    assert_eq!(prompter.asked(), 1);
}

#[tokio::test]
async fn remembered_sites_pass_after_a_restart() {
    let prompter = Arc::new(Fixed {
        remembered: vec!["Example.com".into()],
        ..Fixed::new(SiteAnswer::Denied)
    });
    let mgr = manager(Some(prompter.clone()));
    assert_eq!(
        mgr.decide(Some("session:a"), "example.com", 443).await,
        Verdict::Allow(ApprovalSource::Session)
    );
    assert_eq!(prompter.asked(), 0);
}

#[tokio::test]
async fn removing_a_site_asks_again() {
    let prompter = Arc::new(Fixed::new(SiteAnswer::Denied));
    let mgr = manager(Some(prompter.clone()));
    mgr.add_trusted_domain("session:a", "example.com").await;
    assert_eq!(
        mgr.decide(Some("session:a"), "example.com", 443).await,
        Verdict::Allow(ApprovalSource::Session)
    );
    mgr.remove_trusted_domain("session:a", "example.com").await;
    assert_eq!(
        mgr.decide(Some("session:a"), "example.com", 443).await,
        Verdict::Deny
    );
}

#[tokio::test]
async fn lists_the_configured_sites_then_the_session_ones() {
    let mgr = DomainApprovalManager::new(
        &["github.com".into(), "*.npmjs.org".into()],
        Duration::from_secs(5),
    );
    mgr.add_trusted_domain("session:a", "example.com").await;
    assert_eq!(mgr.list_trusted_domains("session:a").await, vec![
        "github.com".to_string(),
        "*.npmjs.org".to_string(),
        "example.com".to_string(),
    ]);
}
