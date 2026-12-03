//! Leave to drive a device or a window, asked once per session and target
//! through the approval reviewer, so it follows the session's permission
//! mode (asked in default and accept-edits, judged in auto, granted in
//! bypass; plan mode never gets here, the permission gate refuses first).

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use {
    antre_tools::{
        approval::{ApprovalDecision, ApprovalManager, ReviewKind},
        exec::ApprovalBroadcaster,
        fs::shared::FsPathPolicy,
    },
    anyhow::{Result, bail},
};

use crate::{side_panes::workspace, state::GatewayState};

pub struct DeviceGrants {
    approvals: Arc<ApprovalManager>,
    broadcaster: Arc<dyn ApprovalBroadcaster>,
    granted: Mutex<HashSet<(String, String)>>,
}

impl DeviceGrants {
    #[must_use]
    pub fn new(approvals: Arc<ApprovalManager>, broadcaster: Arc<dyn ApprovalBroadcaster>) -> Self {
        Self {
            approvals,
            broadcaster,
            granted: Mutex::new(HashSet::new()),
        }
    }

    #[must_use]
    pub fn is_granted(&self, session_key: &str, target: &str) -> bool {
        self.granted
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&(session_key.to_string(), target.to_string()))
    }

    fn grant(&self, session_key: &str, target: &str) {
        self.granted
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert((session_key.to_string(), target.to_string()));
    }

    /// Ask for `target` in `session_key` unless already granted.
    pub async fn ensure(&self, session_key: &str, target: &str, description: &str) -> Result<()> {
        if self.is_granted(session_key, target) {
            return Ok(());
        }
        let decision = self
            .approvals
            .request_and_wait(
                ReviewKind::DeviceControl,
                description,
                Some(session_key),
                Some(&self.broadcaster),
            )
            .await;
        #[cfg(feature = "metrics")]
        antre_metrics::counter!(
            "antre_device_control_requests_total",
            "decision" => match decision {
                ApprovalDecision::Approved => "approved",
                ApprovalDecision::Denied => "denied",
                ApprovalDecision::Timeout => "timeout",
            }
        )
        .increment(1);
        match decision {
            ApprovalDecision::Approved => {
                self.grant(session_key, target);
                Ok(())
            },
            ApprovalDecision::Denied => bail!("the user declined: {description}"),
            ApprovalDecision::Timeout => bail!("approval timed out for: {description}"),
        }
    }
}

/// Whether the session runs isolated in a container: its agent must not
/// reach the host's emulators or windows unless the config allows it.
pub async fn is_contained(state: &GatewayState, session_key: &str) -> bool {
    let Some(router) = state.sandbox_router.as_ref() else {
        return false;
    };
    if !router.is_sandboxed(session_key).await {
        return false;
    }
    let backend = router.resolve_backend(session_key).await;
    !(backend.runs_on_host() && !backend.provides_fs_isolation())
}

/// `requested` (absolute, or relative to the workspace) as a canonical path
/// inside the session's workspace that `[tools.fs]` allows.
pub fn workspace_file(root: &Path, policy: &FsPathPolicy, requested: &str) -> Result<PathBuf> {
    let joined = if Path::new(requested).is_absolute() {
        PathBuf::from(requested)
    } else {
        root.join(requested)
    };
    let Ok(canonical) = joined.canonicalize() else {
        bail!("{requested} does not exist");
    };
    if !canonical.starts_with(root) {
        bail!("{requested} is outside the session's workspace");
    }
    if let Some(reason) = policy.check(&canonical) {
        bail!("{requested}: {reason}");
    }
    Ok(canonical)
}

/// The session's workspace root, canonical.
pub async fn workspace_root(state: &GatewayState, session_key: &str) -> Result<PathBuf> {
    let root = workspace::resolve_root(state, session_key).await;
    let Some(path) = root.path() else {
        bail!("this session has no workspace");
    };
    Ok(path.canonicalize()?)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {
        super::*,
        antre_tools::approval::{AutoReviewer, PendingApprovalView, ReviewRequest, ReviewVerdict},
        std::{
            sync::atomic::{AtomicUsize, Ordering},
            time::Duration,
        },
    };

    struct Reviewer {
        allow: bool,
        calls: AtomicUsize,
    }

    #[async_trait::async_trait]
    impl AutoReviewer for Reviewer {
        async fn review(&self, request: ReviewRequest<'_>) -> Option<ReviewVerdict> {
            assert_eq!(request.kind, ReviewKind::DeviceControl);
            self.calls.fetch_add(1, Ordering::SeqCst);
            Some(if self.allow {
                ReviewVerdict::Allow
            } else {
                ReviewVerdict::Ask {
                    reason: "check".into(),
                }
            })
        }
    }

    struct Quiet;

    #[async_trait::async_trait]
    impl ApprovalBroadcaster for Quiet {
        async fn broadcast_request(
            &self,
            _: &str,
            _: &str,
            _: Option<&str>,
        ) -> antre_tools::Result<()> {
            Ok(())
        }

        async fn broadcast_pending(&self, _: &PendingApprovalView) -> antre_tools::Result<()> {
            Ok(())
        }

        async fn broadcast_resolved(
            &self,
            _: &str,
            _: &ApprovalDecision,
            _: Option<&str>,
        ) -> antre_tools::Result<()> {
            Ok(())
        }
    }

    fn grants(allow: bool) -> (DeviceGrants, Arc<Reviewer>) {
        let mut manager = ApprovalManager::default();
        manager.timeout = Duration::from_millis(20);
        let reviewer = Arc::new(Reviewer {
            allow,
            calls: AtomicUsize::new(0),
        });
        manager.set_auto_reviewer(Arc::clone(&reviewer) as Arc<dyn AutoReviewer>);
        (
            DeviceGrants::new(Arc::new(manager), Arc::new(Quiet)),
            reviewer,
        )
    }

    #[tokio::test]
    async fn a_grant_is_asked_once_per_session_and_target() {
        let (grants, reviewer) = grants(true);
        grants
            .ensure("s1", "android:emulator-5554", "drive it")
            .await
            .unwrap();
        grants
            .ensure("s1", "android:emulator-5554", "drive it")
            .await
            .unwrap();
        assert_eq!(reviewer.calls.load(Ordering::SeqCst), 1);
        assert!(grants.is_granted("s1", "android:emulator-5554"));
        assert!(!grants.is_granted("s2", "android:emulator-5554"));
        assert!(!grants.is_granted("s1", "ios:other"));
        grants
            .ensure("s2", "android:emulator-5554", "drive it")
            .await
            .unwrap();
        assert_eq!(reviewer.calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn an_unanswered_request_grants_nothing() {
        let (grants, _) = grants(false);
        let error = grants
            .ensure("s1", "desktop:42", "drive it")
            .await
            .unwrap_err();
        assert!(error.to_string().contains("timed out"));
        assert!(!grants.is_granted("s1", "desktop:42"));
    }

    #[test]
    fn workspace_files_stay_inside_and_obey_the_policy() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("build/App.app")).unwrap();
        std::fs::write(root.join("app.apk"), b"PK").unwrap();
        std::fs::write(root.join("secret.apk"), b"PK").unwrap();
        let policy = FsPathPolicy::new(&[], &[format!("{}/secret.apk", root.display())]).unwrap();

        assert_eq!(
            workspace_file(&root, &policy, "app.apk").unwrap(),
            root.join("app.apk")
        );
        let absolute = format!("{}/build/App.app", root.display());
        assert_eq!(
            workspace_file(&root, &policy, &absolute).unwrap(),
            root.join("build/App.app")
        );
        assert!(workspace_file(&root, &policy, "secret.apk").is_err());
        assert!(workspace_file(&root, &policy, "missing.apk").is_err());
        assert!(workspace_file(&root, &policy, "../outside.apk").is_err());
        assert!(workspace_file(&root, &policy, "/etc/hosts").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_out_of_the_workspace_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("evil.apk"), b"PK").unwrap();
        std::os::unix::fs::symlink(outside.path().join("evil.apk"), root.join("link.apk")).unwrap();
        assert!(workspace_file(&root, &FsPathPolicy::default(), "link.apk").is_err());
    }
}
