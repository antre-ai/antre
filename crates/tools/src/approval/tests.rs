use super::*;

#[test]
fn test_extract_first_bin() {
    assert_eq!(extract_first_bin("echo hello"), Some("echo"));
    assert_eq!(extract_first_bin("/usr/bin/jq ."), Some("jq"));
    assert_eq!(extract_first_bin("FOO=bar echo hi"), Some("echo"));
    assert_eq!(extract_first_bin("  ls -la"), Some("ls"));
}

#[test]
fn test_is_safe_command() {
    assert!(is_safe_command("echo hello"));
    assert!(is_safe_command("jq '.key'"));
    assert!(is_safe_command("/usr/bin/grep pattern"));
    assert!(!is_safe_command("rm -rf /"));
    assert!(!is_safe_command("curl https://evil.com"));
}

#[test]
fn test_allowlist_matching() {
    let list = vec!["git".into(), "cargo*".into(), "npm".into()];
    assert!(matches_allowlist("git status", &list));
    assert!(matches_allowlist("cargo build", &list));
    assert!(matches_allowlist("cargo-clippy", &list));
    assert!(!matches_allowlist("rm -rf /", &list));
}

#[test]
fn test_parse_approval_mode_aliases() {
    assert_eq!(ApprovalMode::parse("on-miss"), Some(ApprovalMode::OnMiss));
    assert_eq!(ApprovalMode::parse("smart"), Some(ApprovalMode::OnMiss));
    assert_eq!(ApprovalMode::parse("always"), Some(ApprovalMode::Always));
    assert_eq!(ApprovalMode::parse("never"), Some(ApprovalMode::Off));
    assert_eq!(ApprovalMode::parse("bogus"), None);
}

#[test]
fn test_parse_security_level_aliases() {
    assert_eq!(
        SecurityLevel::parse("allowlist"),
        Some(SecurityLevel::Allowlist)
    );
    assert_eq!(
        SecurityLevel::parse("permissive"),
        Some(SecurityLevel::Full)
    );
    assert_eq!(SecurityLevel::parse("full"), Some(SecurityLevel::Full));
    assert_eq!(SecurityLevel::parse("strict"), Some(SecurityLevel::Deny));
    assert_eq!(SecurityLevel::parse("deny"), Some(SecurityLevel::Deny));
    assert_eq!(SecurityLevel::parse("bogus"), None);
}

#[tokio::test]
async fn test_approval_off_mode() {
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        ..Default::default()
    };
    // Non-dangerous commands proceed when mode is off and allowlist is empty.
    let action = mgr.check_command("curl https://example.com").await.unwrap();
    assert_eq!(action, ApprovalAction::Proceed);
}

#[tokio::test]
async fn test_approval_off_with_allowlist_match() {
    // Regression test for moltis-org/moltis#654: non-empty allowlist must be
    // enforced even when approval_mode is off (headless deployments).
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        ..Default::default()
    }
    .with_allowlist(vec!["git *".into()]);
    let action = mgr.check_command("git status").await.unwrap();
    assert_eq!(action, ApprovalAction::Proceed);
}

#[tokio::test]
async fn test_approval_off_with_allowlist_miss_denies() {
    // Regression test for moltis-org/moltis#654: commands outside the
    // configured allowlist must be denied in Off mode, not silently proceeded.
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        ..Default::default()
    }
    .with_allowlist(vec!["git *".into()]);
    let err = mgr
        .check_command("curl https://evil.example.com")
        .await
        .expect_err("expected denial for non-allowlisted command in off mode");
    assert!(
        err.to_string().contains("not in allowlist"),
        "unexpected error message: {err}"
    );
}

#[tokio::test]
async fn test_approval_off_with_allowlist_safe_bin() {
    // Safe bins are still allowed in Off mode so operators don't have to
    // enumerate them in every allowlist.
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        ..Default::default()
    }
    .with_allowlist(vec!["git *".into()]);
    let action = mgr.check_command("echo hi").await.unwrap();
    assert_eq!(action, ApprovalAction::Proceed);
}

#[tokio::test]
async fn test_approval_off_empty_allowlist_unrestricted() {
    // Explicit contract lock: Off mode with an empty allowlist preserves
    // historical unrestricted semantics.
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        ..Default::default()
    };
    let action = mgr
        .check_command(r#"python3 -c "print('hi')""#)
        .await
        .unwrap();
    assert_eq!(action, ApprovalAction::Proceed);
}

#[tokio::test]
async fn test_approval_off_full_security_bypasses_allowlist() {
    // SecurityLevel::Full short-circuits before the mode match, so even an
    // explicit allowlist has no effect.
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        security_level: SecurityLevel::Full,
        ..Default::default()
    }
    .with_allowlist(vec!["git *".into()]);
    let action = mgr.check_command("curl https://example.com").await.unwrap();
    assert_eq!(action, ApprovalAction::Proceed);
}

#[tokio::test]
async fn test_approval_always_mode() {
    let mgr = ApprovalManager {
        mode: ApprovalMode::Always,
        ..Default::default()
    };
    let action = mgr.check_command("echo hi").await.unwrap();
    assert_eq!(action, ApprovalAction::NeedsApproval);
}

#[tokio::test]
async fn test_approval_on_miss_safe() {
    let mgr = ApprovalManager::default();
    let action = mgr.check_command("echo hi").await.unwrap();
    assert_eq!(action, ApprovalAction::Proceed);
}

#[tokio::test]
async fn test_approval_on_miss_unsafe() {
    let mgr = ApprovalManager::default();
    let action = mgr.check_command("rm -rf /").await.unwrap();
    assert_eq!(action, ApprovalAction::NeedsApproval);
}

#[tokio::test]
async fn test_deny_security_level() {
    let mgr = ApprovalManager {
        security_level: SecurityLevel::Deny,
        ..Default::default()
    };
    assert!(mgr.check_command("echo hi").await.is_err());
}

// --- Dangerous pattern detection ---

#[test]
fn test_dangerous_rm_rf_root() {
    assert_eq!(
        check_dangerous("rm -rf /"),
        Some("rm -r on filesystem root")
    );
    assert_eq!(
        check_dangerous("rm -rf /*"),
        Some("rm -r on filesystem root")
    );
    assert_eq!(check_dangerous("rm -r /"), Some("rm -r on filesystem root"));
}

#[test]
fn test_heredoc_body_not_flagged_as_dangerous() {
    let command = "cat > /tmp/safety-test.md << 'EOF'\n\
WARNING: never run rm -rf / on a production server\n\
EOF\n";

    assert!(check_dangerous(command).is_none());
}

#[test]
fn test_heredoc_executable_lines_still_flagged_as_dangerous() {
    let command = "cat <<EOF\n\
plain text only\n\
EOF\n\
rm -rf /\n";

    assert_eq!(check_dangerous(command), Some("rm -r on filesystem root"));
}

#[test]
fn test_unterminated_heredoc_body_still_scanned_as_dangerous() {
    let command = "cat <<EOF\n\
rm -rf /\n";

    assert_eq!(check_dangerous(command), Some("rm -r on filesystem root"));
}

#[test]
fn test_strip_tabs_heredoc_body_not_flagged_as_dangerous() {
    let command = "cat <<-EOF\n\
\tWARNING: never run rm -rf / on a production server\n\
\tEOF\n";

    assert!(check_dangerous(command).is_none());
}

#[test]
fn test_dangerous_rm_rf_home() {
    assert_eq!(check_dangerous("rm -rf ~"), Some("rm -r on home directory"));
    assert_eq!(
        check_dangerous("rm -rf $HOME"),
        Some("rm -r on home directory")
    );
}

#[test]
fn test_dangerous_git_reset_hard() {
    assert_eq!(
        check_dangerous("git reset --hard"),
        Some("git reset --hard")
    );
    assert_eq!(
        check_dangerous("git reset --hard HEAD~1"),
        Some("git reset --hard")
    );
}

#[test]
fn test_dangerous_git_force_push() {
    assert_eq!(
        check_dangerous("git push --force origin main"),
        Some("git force push")
    );
    assert_eq!(
        check_dangerous("git push -f origin main"),
        Some("git force push")
    );
    assert_eq!(
        check_dangerous("git push --force-with-lease origin main"),
        Some("git force push")
    );
}

#[test]
fn test_dangerous_drop_table() {
    assert_eq!(
        check_dangerous(r#"psql -c "DROP TABLE users""#),
        Some("DROP TABLE/DATABASE")
    );
    assert_eq!(
        check_dangerous("DROP DATABASE production"),
        Some("DROP TABLE/DATABASE")
    );
}

#[test]
fn test_dangerous_mkfs() {
    assert_eq!(
        check_dangerous("mkfs.ext4 /dev/sda1"),
        Some("make filesystem")
    );
}

#[test]
fn test_dangerous_docker_prune() {
    assert_eq!(
        check_dangerous("docker system prune"),
        Some("docker system prune")
    );
    assert_eq!(
        check_dangerous("docker system prune -a --volumes"),
        Some("docker system prune")
    );
}

#[test]
fn test_dangerous_truncate() {
    assert_eq!(check_dangerous("TRUNCATE TABLE sessions"), Some("TRUNCATE"));
}

#[test]
fn test_dangerous_terraform_destroy() {
    assert_eq!(
        check_dangerous("terraform destroy -auto-approve"),
        Some("terraform destroy")
    );
}

#[test]
fn test_dangerous_git_clean_force() {
    assert_eq!(
        check_dangerous("git clean -fd"),
        Some("git clean with force")
    );
}

#[test]
fn test_dangerous_git_stash_drop() {
    assert_eq!(
        check_dangerous("git stash drop"),
        Some("git stash drop/clear")
    );
    assert_eq!(
        check_dangerous("git stash clear"),
        Some("git stash drop/clear")
    );
}

#[test]
fn test_safe_commands_not_flagged() {
    assert!(check_dangerous("git status").is_none());
    assert!(check_dangerous("ls -la").is_none());
    assert!(check_dangerous("cargo build").is_none());
    assert!(check_dangerous("echo hello").is_none());
    assert!(check_dangerous("git push origin main").is_none());
    assert!(check_dangerous("rm file.txt").is_none());
    assert!(check_dangerous("docker ps").is_none());
}

#[tokio::test]
async fn test_dangerous_overridden_by_allowlist() {
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        ..Default::default()
    }
    .with_allowlist(vec!["rm*".into()]);
    let action = mgr.check_command("rm -rf /").await.unwrap();
    assert_eq!(action, ApprovalAction::Proceed);
}

#[tokio::test]
async fn test_dangerous_denied_when_mode_off() {
    // In Off mode dangerous commands must be denied (not NeedsApproval),
    // otherwise headless agents hang waiting for an approver that never
    // arrives (moltis-org/moltis#654).
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        ..Default::default()
    };
    let err = mgr
        .check_command("rm -rf /")
        .await
        .expect_err("expected denial for dangerous command in off mode");
    assert!(
        err.to_string().contains("dangerous command pattern"),
        "unexpected error message: {err}"
    );
}

#[tokio::test]
async fn test_heredoc_body_allowed_when_mode_off() {
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        ..Default::default()
    };
    let command = "cat > /tmp/safety-test.md << 'EOF'\n\
WARNING: never run rm -rf / on a production server\n\
EOF\n";

    let action = mgr.check_command(command).await.unwrap();
    assert_eq!(action, ApprovalAction::Proceed);
}

#[tokio::test]
async fn test_dangerous_denied_when_mode_off_full_security() {
    // Full security level does not change the safety floor: dangerous
    // commands are still denied in Off mode.
    let mgr = ApprovalManager {
        mode: ApprovalMode::Off,
        security_level: SecurityLevel::Full,
        ..Default::default()
    };
    let err = mgr
        .check_command("git reset --hard")
        .await
        .expect_err("expected denial for dangerous command in off+full");
    assert!(
        err.to_string().contains("dangerous command pattern"),
        "unexpected error message: {err}"
    );
}

#[tokio::test]
async fn test_dangerous_forces_approval_when_full() {
    let mgr = ApprovalManager {
        security_level: SecurityLevel::Full,
        ..Default::default()
    };
    let action = mgr.check_command("git reset --hard").await.unwrap();
    assert_eq!(action, ApprovalAction::NeedsApproval);
}

#[tokio::test]
async fn test_pending_requests_for_session_filters_other_sessions() {
    let mgr = ApprovalManager::default();
    let _ = mgr.create_request("echo one", Some("session:a")).await;
    let _ = mgr.create_request("echo two", Some("session:b")).await;
    let _ = mgr.create_request("echo three", Some("session:a")).await;

    let pending = mgr.pending_requests_for_session("session:a").await;
    assert_eq!(pending.len(), 2);
    assert!(
        pending
            .iter()
            .all(|request| request.session_key.as_deref() == Some("session:a"))
    );
}

#[tokio::test]
async fn remembered_approval_uses_pending_command_not_caller_value() {
    let manager = ApprovalManager::default();
    let (id, _receiver) = manager
        .create_request("original-command --flag", None)
        .await;
    manager
        .resolve(
            &id,
            ApprovalDecision::Approved,
            Some("different-command --flag"),
        )
        .await;

    assert_eq!(
        manager
            .check_command("original-command --flag")
            .await
            .unwrap(),
        ApprovalAction::Proceed
    );
    assert_eq!(
        manager
            .check_command("different-command --flag")
            .await
            .unwrap(),
        ApprovalAction::NeedsApproval
    );
}

#[derive(Default)]
struct RecordingStore {
    entries: std::sync::Mutex<Vec<String>>,
    fail: bool,
}

#[async_trait::async_trait]
impl AllowlistStore for RecordingStore {
    async fn add(&self, entry: &str) -> Result<()> {
        if self.fail {
            return Err(Error::message("disk full"));
        }
        self.entries.lock().unwrap().push(entry.to_string());
        Ok(())
    }

    async fn remove(&self, entry: &str) -> Result<()> {
        self.entries
            .lock()
            .unwrap()
            .retain(|existing| existing != entry);
        Ok(())
    }
}

#[tokio::test]
async fn always_allow_stores_the_exact_command_in_the_allowlist() {
    let store = Arc::new(RecordingStore::default());
    let manager = ApprovalManager::default()
        .with_allowlist(vec!["git *".into()])
        .with_allowlist_store(store.clone());
    let (id, _receiver) = manager.create_request("cargo build", None).await;
    assert!(
        manager
            .resolve(&id, ApprovalDecision::Approved, Some("cargo build"))
            .await
    );

    assert_eq!(manager.allowlist().await, vec![
        "git *".to_string(),
        "cargo build".to_string()
    ]);
    assert_eq!(*store.entries.lock().unwrap(), vec![
        "cargo build".to_string()
    ]);
    assert_eq!(
        manager.check_command("cargo build").await.unwrap(),
        ApprovalAction::Proceed
    );
    assert_eq!(
        manager
            .check_command("cargo build --release")
            .await
            .unwrap(),
        ApprovalAction::NeedsApproval
    );
}

#[tokio::test]
async fn always_allow_can_widen_to_an_offered_pattern() {
    let manager = ApprovalManager::default();
    let (id, _receiver) = manager.create_request("cargo build", None).await;
    let view = manager.pending_requests().await.remove(0);
    assert_eq!(view.always_options, vec![
        "cargo build".to_string(),
        "cargo *".to_string()
    ]);
    assert!(
        manager
            .resolve(&id, ApprovalDecision::Approved, Some("cargo *"))
            .await
    );
    assert_eq!(
        manager.check_command("cargo test -p foo").await.unwrap(),
        ApprovalAction::Proceed
    );
}

#[tokio::test]
async fn unoffered_entry_falls_back_to_the_exact_command() {
    let manager = ApprovalManager::default();
    let (id, receiver) = manager.create_request("cargo build", None).await;
    assert!(
        manager
            .resolve(&id, ApprovalDecision::Approved, Some("*"))
            .await
    );
    assert_eq!(receiver.await.unwrap(), ApprovalDecision::Approved);
    assert_eq!(manager.allowlist().await, vec!["cargo build".to_string()]);
}

#[tokio::test]
async fn failed_store_approves_once() {
    let failing = ApprovalManager::default().with_allowlist_store(Arc::new(RecordingStore {
        fail: true,
        ..Default::default()
    }));
    let (id, receiver) = failing.create_request("cargo build", None).await;
    assert!(
        !failing
            .resolve(&id, ApprovalDecision::Approved, Some("cargo build"))
            .await
    );
    assert_eq!(receiver.await.unwrap(), ApprovalDecision::Approved);
    assert!(failing.allowlist().await.is_empty());
}

#[tokio::test]
async fn dangerous_commands_cannot_be_always_allowed() {
    let manager = ApprovalManager::default();
    let (id, _receiver) = manager.create_request("rm -rf /", None).await;
    assert!(
        manager.pending_requests().await[0]
            .always_options
            .is_empty()
    );
    assert!(
        !manager
            .resolve(&id, ApprovalDecision::Approved, Some("rm -rf /"))
            .await
    );
    assert_eq!(
        manager.check_command("rm -rf /").await.unwrap(),
        ApprovalAction::NeedsApproval
    );
}

#[tokio::test]
async fn revoke_removes_the_entry_and_persists() {
    let store = Arc::new(RecordingStore::default());
    let manager = ApprovalManager::default().with_allowlist_store(store.clone());
    assert!(manager.allow_always("cargo build").await.unwrap());
    assert!(!manager.allow_always("cargo build").await.unwrap());
    assert!(manager.revoke("cargo build").await.unwrap());
    assert!(!manager.revoke("cargo build").await.unwrap());
    assert!(manager.allowlist().await.is_empty());
    assert!(store.entries.lock().unwrap().is_empty());
    assert_eq!(
        manager.check_command("cargo build").await.unwrap(),
        ApprovalAction::NeedsApproval
    );
}

#[tokio::test]
async fn allow_once_is_not_remembered() {
    let manager = ApprovalManager::default();
    let (id, _receiver) = manager.create_request("cargo build", None).await;
    assert!(!manager.resolve(&id, ApprovalDecision::Approved, None).await);
    assert!(manager.allowlist().await.is_empty());
    assert_eq!(
        manager.check_command("cargo build").await.unwrap(),
        ApprovalAction::NeedsApproval
    );
}

#[tokio::test]
async fn pending_request_carries_expiry() {
    let manager = ApprovalManager {
        timeout: Duration::from_secs(30),
        ..Default::default()
    };
    let before = now_epoch_ms();
    let _ = manager.create_request("make", Some("s1")).await;
    let pending = manager.pending_requests().await;
    assert_eq!(pending.len(), 1);
    assert!(pending[0].expires_at_ms >= before + 30_000);
    assert!(pending[0].expires_at_ms <= now_epoch_ms() + 30_000);
}

#[derive(Default)]
struct RecordingBroadcaster {
    pending: tokio::sync::Mutex<Vec<PendingApprovalView>>,
    resolved: tokio::sync::Mutex<Vec<(String, ApprovalDecision)>>,
}

#[async_trait::async_trait]
impl ApprovalBroadcaster for RecordingBroadcaster {
    async fn broadcast_request(&self, _: &str, _: &str, _: Option<&str>) -> Result<()> {
        Ok(())
    }

    async fn broadcast_pending(&self, request: &PendingApprovalView) -> Result<()> {
        self.pending.lock().await.push(request.clone());
        Ok(())
    }

    async fn broadcast_resolved(
        &self,
        request_id: &str,
        decision: &ApprovalDecision,
        _: Option<&str>,
    ) -> Result<()> {
        self.resolved
            .lock()
            .await
            .push((request_id.to_string(), decision.clone()));
        Ok(())
    }
}

#[tokio::test]
async fn timed_out_request_is_dropped_and_announced() {
    let manager = ApprovalManager {
        timeout: Duration::from_millis(20),
        ..Default::default()
    };
    let recorder = Arc::new(RecordingBroadcaster::default());
    let broadcaster: Arc<dyn ApprovalBroadcaster> = recorder.clone();
    let decision = manager
        .request_and_wait(
            ReviewKind::Command,
            "sleep 1",
            Some("s1"),
            Some(&broadcaster),
        )
        .await;
    assert_eq!(decision, ApprovalDecision::Timeout);
    assert!(manager.pending_requests().await.is_empty());
    let pending = recorder.pending.lock().await;
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].session_key.as_deref(), Some("s1"));
    let resolved = recorder.resolved.lock().await;
    assert_eq!(resolved.as_slice(), &[(
        pending[0].id.clone(),
        ApprovalDecision::Timeout
    )]);
}

mod auto_review;

mod env_prefix;
mod external;
