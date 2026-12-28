//! Sites outside the trusted list, asked for from a session's sandbox: the
//! session's permission level decides who answers.

use std::sync::Arc;

use {
    antre_network_filter::domain_approval::{SiteAnswer, SitePrompter},
    antre_protocol::PermissionMode,
    antre_tools::{
        approval::{ApprovalDecision, ApprovalManager, AutoOutcome, ReviewKind},
        exec::ApprovalBroadcaster,
    },
    async_trait::async_trait,
    tokio::sync::OnceCell,
    tracing::{info, warn},
};

use crate::{approval::GatewayApprovalBroadcaster, state::GatewayState};

/// Who answers for a site outside the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SitePolicy {
    /// Plan mode is read-only and "Sans confirmation" never asks: the site
    /// stays blocked.
    Refuse,
    Ask,
    /// The auto-mode reviewer, then the user if it flags the site.
    Review,
}

pub(crate) fn site_policy(mode: PermissionMode) -> SitePolicy {
    match mode {
        PermissionMode::Plan | PermissionMode::Bypass => SitePolicy::Refuse,
        PermissionMode::Default => SitePolicy::Ask,
        PermissionMode::Auto => SitePolicy::Review,
    }
}

fn answer(decision: ApprovalDecision, always: bool) -> SiteAnswer {
    match decision {
        ApprovalDecision::Approved if always => SiteAnswer::Always,
        ApprovalDecision::Approved => SiteAnswer::Once,
        ApprovalDecision::Denied => SiteAnswer::Denied,
        ApprovalDecision::Timeout => SiteAnswer::Timeout,
    }
}

/// Sites allowed "always", per session, in `sandbox_trusted_sites`.
pub(crate) struct SiteStore {
    pool: sqlx::SqlitePool,
}

impl SiteStore {
    pub(crate) fn new(pool: sqlx::SqlitePool) -> Self {
        Self { pool }
    }

    pub(crate) async fn add(&self, session_key: &str, domain: &str) -> sqlx::Result<()> {
        let now = time::OffsetDateTime::now_utc().unix_timestamp();
        sqlx::query(
            "INSERT OR IGNORE INTO sandbox_trusted_sites (session_key, domain, created_at) \
             VALUES (?, ?, ?)",
        )
        .bind(session_key)
        .bind(domain.to_lowercase())
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub(crate) async fn list(&self, session_key: &str) -> sqlx::Result<Vec<String>> {
        sqlx::query_scalar(
            "SELECT domain FROM sandbox_trusted_sites WHERE session_key = ? ORDER BY domain",
        )
        .bind(session_key)
        .fetch_all(&self.pool)
        .await
    }
}

/// Answers the proxy for a session, once the gateway state exists.
pub(crate) struct GatewaySitePrompter {
    state: Arc<OnceCell<Arc<GatewayState>>>,
    approvals: Arc<ApprovalManager>,
    store: SiteStore,
}

impl GatewaySitePrompter {
    pub(crate) fn new(
        state: Arc<OnceCell<Arc<GatewayState>>>,
        approvals: Arc<ApprovalManager>,
        store: SiteStore,
    ) -> Self {
        Self {
            state,
            approvals,
            store,
        }
    }

    async fn ask_user(
        &self,
        state: &Arc<GatewayState>,
        session: &str,
        site: &str,
        reason: Option<String>,
    ) -> SiteAnswer {
        let broadcaster: Arc<dyn ApprovalBroadcaster> =
            Arc::new(GatewayApprovalBroadcaster::new(Arc::clone(state)));
        let (decision, always) = self
            .approvals
            .request_site_and_wait(site, session, reason, &broadcaster)
            .await;
        answer(decision, always)
    }
}

#[async_trait]
impl SitePrompter for GatewaySitePrompter {
    async fn decide(&self, session: &str, domain: &str, port: u16) -> SiteAnswer {
        let Some(state) = self.state.get() else {
            return SiteAnswer::Denied;
        };
        let mode = crate::permission_modes::mode_for(state, session).await;
        let site = format!("{domain}:{port}");
        let result = match site_policy(mode) {
            SitePolicy::Refuse => SiteAnswer::Denied,
            SitePolicy::Ask => self.ask_user(state, session, &site, None).await,
            SitePolicy::Review => {
                let description = format!("open {site} from the sandbox");
                match self
                    .approvals
                    .auto_review(ReviewKind::Site, &description, Some(session))
                    .await
                {
                    AutoOutcome::Approved => SiteAnswer::Once,
                    AutoOutcome::Ask { reason } => {
                        self.ask_user(state, session, &site, reason).await
                    },
                }
            },
        };
        if result == SiteAnswer::Always
            && let Err(error) = self.store.add(session, domain).await
        {
            warn!(session, domain, %error, "could not store the site; allowed until restart");
        }
        info!(
            session,
            domain,
            mode = mode.as_str(),
            answer = ?result,
            "sandbox site decided"
        );
        #[cfg(feature = "metrics")]
        antre_metrics::counter!(
            "antre_sandbox_site_decisions_total",
            "mode" => mode.as_str(),
            "answer" => match result {
                SiteAnswer::Once => "once",
                SiteAnswer::Always => "always",
                SiteAnswer::Denied => "denied",
                SiteAnswer::Timeout => "timeout",
            }
        )
        .increment(1);
        result
    }

    async fn remembered(&self, session: &str) -> Vec<String> {
        self.store.list(session).await.unwrap_or_else(|error| {
            warn!(session, %error, "could not read the session's allowed sites");
            Vec::new()
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn the_level_decides_who_answers() {
        assert_eq!(site_policy(PermissionMode::Plan), SitePolicy::Refuse);
        assert_eq!(site_policy(PermissionMode::Bypass), SitePolicy::Refuse);
        assert_eq!(site_policy(PermissionMode::Default), SitePolicy::Ask);
        assert_eq!(site_policy(PermissionMode::Auto), SitePolicy::Review);
    }

    #[test]
    fn approvals_map_to_site_answers() {
        assert_eq!(answer(ApprovalDecision::Approved, true), SiteAnswer::Always);
        assert_eq!(answer(ApprovalDecision::Approved, false), SiteAnswer::Once);
        assert_eq!(answer(ApprovalDecision::Denied, true), SiteAnswer::Denied);
        assert_eq!(
            answer(ApprovalDecision::Timeout, false),
            SiteAnswer::Timeout
        );
    }

    async fn store() -> SiteStore {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query(include_str!(
            "../migrations/20261228000000_sandbox_trusted_sites.sql"
        ))
        .execute(&pool)
        .await
        .unwrap();
        SiteStore::new(pool)
    }

    #[tokio::test]
    async fn always_sites_are_kept_per_session() {
        let store = store().await;
        store.add("session:a", "Example.com").await.unwrap();
        store.add("session:a", "example.com").await.unwrap();
        store.add("session:b", "other.test").await.unwrap();
        assert_eq!(store.list("session:a").await.unwrap(), vec![
            "example.com".to_string()
        ]);
        assert_eq!(store.list("session:b").await.unwrap(), vec![
            "other.test".to_string()
        ]);
        assert!(store.list("session:c").await.unwrap().is_empty());
    }

    /// A prompter with no gateway state yet refuses rather than asking.
    #[tokio::test]
    async fn before_startup_completes_sites_are_refused() {
        let prompter = GatewaySitePrompter::new(
            Arc::new(OnceCell::new()),
            Arc::new(ApprovalManager::default()),
            store().await,
        );
        assert_eq!(
            prompter.decide("session:a", "example.com", 443).await,
            SiteAnswer::Denied
        );
    }
}
