//! Domain decisions for trusted-network mode.
//!
//! A domain on the configured list passes for everyone. Any other domain
//! passes only for the session the request comes from, once that session's
//! [`SitePrompter`] has answered for it; requests that belong to no session
//! are refused.

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};

use {
    async_trait::async_trait,
    tokio::sync::{Mutex, RwLock, oneshot},
    tracing::{debug, instrument, warn},
};

#[cfg(feature = "metrics")]
use antre_metrics::{counter, histogram};

use crate::{ApprovalSource, DomainPattern};

/// How long a site allowed "once" stays open for the session, so the many
/// connections of one command ask a single time.
pub const ONCE_WINDOW: Duration = Duration::from_secs(10 * 60);

/// The answer for a site outside the configured list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SiteAnswer {
    /// Allow it for a short while.
    Once,
    /// Allow it for the session from now on.
    Always,
    Denied,
    Timeout,
}

/// Decides, for one session, a site outside the configured list: by the
/// session's permission level, the auto-mode reviewer or the user.
#[async_trait]
pub trait SitePrompter: Send + Sync {
    async fn decide(&self, session: &str, domain: &str, port: u16) -> SiteAnswer;

    /// Sites the session allowed "always" before a restart.
    async fn remembered(&self, _session: &str) -> Vec<String> {
        Vec::new()
    }
}

/// What the proxy does with a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    Allow(ApprovalSource),
    Deny,
    Timeout,
    /// Outside the list and from no known session.
    Unattributed,
}

type Key = (String, String);

/// Domain decisions for trusted network mode.
pub struct DomainApprovalManager {
    config_allowlist: Vec<DomainPattern>,
    session_allowlist: RwLock<HashMap<String, HashSet<String>>>,
    loaded_sessions: RwLock<HashSet<String>>,
    allowed_once: RwLock<HashMap<Key, Instant>>,
    /// Requests waiting on a question already asked for the same site.
    in_flight: Mutex<HashMap<Key, Vec<oneshot::Sender<SiteAnswer>>>>,
    prompter: OnceLock<Arc<dyn SitePrompter>>,
    timeout: Duration,
}

impl DomainApprovalManager {
    /// `timeout` bounds the wait for an answer, whatever the prompter does.
    pub fn new(allowed_domains: &[String], timeout: Duration) -> Self {
        Self {
            config_allowlist: allowed_domains
                .iter()
                .map(|s| DomainPattern::parse(s))
                .collect(),
            session_allowlist: RwLock::new(HashMap::new()),
            loaded_sessions: RwLock::new(HashSet::new()),
            allowed_once: RwLock::new(HashMap::new()),
            in_flight: Mutex::new(HashMap::new()),
            prompter: OnceLock::new(),
            timeout,
        }
    }

    /// Install who decides sites outside the list. Set once; later calls
    /// are ignored. Without one, those sites are refused.
    pub fn set_prompter(&self, prompter: Arc<dyn SitePrompter>) {
        let _ = self.prompter.set(prompter);
    }

    fn on_config_list(&self, domain: &str) -> bool {
        // An empty list is audit-only: everything passes.
        self.config_allowlist.is_empty()
            || self
                .config_allowlist
                .iter()
                .any(|pattern| pattern.matches(domain))
    }

    async fn load_remembered(&self, session: &str) {
        if self.loaded_sessions.read().await.contains(session) {
            return;
        }
        let Some(prompter) = self.prompter.get() else {
            return;
        };
        let sites = prompter.remembered(session).await;
        let mut loaded = self.loaded_sessions.write().await;
        if !loaded.insert(session.to_string()) {
            return;
        }
        if !sites.is_empty() {
            self.session_allowlist
                .write()
                .await
                .entry(session.to_string())
                .or_default()
                .extend(sites.into_iter().map(|site| site.to_lowercase()));
        }
    }

    async fn allowed_for_session(&self, session: &str, domain: &str) -> bool {
        self.load_remembered(session).await;
        if self
            .session_allowlist
            .read()
            .await
            .get(session)
            .is_some_and(|domains| domains.contains(domain))
        {
            return true;
        }
        let key = (session.to_string(), domain.to_string());
        self.allowed_once
            .read()
            .await
            .get(&key)
            .is_some_and(|until| *until > Instant::now())
    }

    /// Decide a request for `domain:port` from `session` (`None` when it
    /// carried no known proxy token).
    #[instrument(skip(self), fields(session = ?session, domain = %domain))]
    pub async fn decide(&self, session: Option<&str>, domain: &str, port: u16) -> Verdict {
        let domain = domain.to_lowercase();
        if self.on_config_list(&domain) {
            #[cfg(feature = "metrics")]
            counter!("domain_checks_total", "result" => "allowed", "source" => "config")
                .increment(1);
            return Verdict::Allow(ApprovalSource::Config);
        }
        let Some(session) = session else {
            #[cfg(feature = "metrics")]
            counter!("domain_checks_total", "result" => "denied", "source" => "unattributed")
                .increment(1);
            return Verdict::Unattributed;
        };
        if self.allowed_for_session(session, &domain).await {
            #[cfg(feature = "metrics")]
            counter!("domain_checks_total", "result" => "allowed", "source" => "session")
                .increment(1);
            return Verdict::Allow(ApprovalSource::Session);
        }
        match self.ask(session, &domain, port).await {
            SiteAnswer::Once | SiteAnswer::Always => Verdict::Allow(ApprovalSource::UserPrompt),
            SiteAnswer::Denied => Verdict::Deny,
            SiteAnswer::Timeout => Verdict::Timeout,
        }
    }

    /// Ask once per session and site; requests arriving meanwhile wait for
    /// the same answer.
    async fn ask(&self, session: &str, domain: &str, port: u16) -> SiteAnswer {
        let Some(prompter) = self.prompter.get().cloned() else {
            return SiteAnswer::Denied;
        };
        let key = (session.to_string(), domain.to_string());
        {
            let mut in_flight = self.in_flight.lock().await;
            if let Some(waiters) = in_flight.get_mut(&key) {
                let (tx, rx) = oneshot::channel();
                waiters.push(tx);
                drop(in_flight);
                return rx.await.unwrap_or(SiteAnswer::Denied);
            }
            in_flight.insert(key.clone(), Vec::new());
        }

        #[cfg(feature = "metrics")]
        let start = Instant::now();
        let answer = match tokio::time::timeout(
            self.timeout,
            prompter.decide(session, domain, port),
        )
        .await
        {
            Ok(answer) => answer,
            Err(_) => {
                warn!(session, domain, "site decision timed out");
                SiteAnswer::Timeout
            },
        };
        #[cfg(feature = "metrics")]
        {
            histogram!("domain_approval_wait_duration_seconds")
                .record(start.elapsed().as_secs_f64());
            counter!("domain_approval_decisions_total", "decision" => match answer {
                SiteAnswer::Once => "once",
                SiteAnswer::Always => "always",
                SiteAnswer::Denied => "denied",
                SiteAnswer::Timeout => "timeout",
            })
            .increment(1);
        }
        self.remember(session, domain, answer).await;

        let waiters = self.in_flight.lock().await.remove(&key).unwrap_or_default();
        for waiter in waiters {
            let _ = waiter.send(answer);
        }
        debug!(session, domain, ?answer, "site decided");
        answer
    }

    async fn remember(&self, session: &str, domain: &str, answer: SiteAnswer) {
        match answer {
            SiteAnswer::Always => self.add_trusted_domain(session, domain).await,
            SiteAnswer::Once => {
                let mut once = self.allowed_once.write().await;
                let now = Instant::now();
                once.retain(|_, until| *until > now);
                once.insert((session.to_string(), domain.to_string()), now + ONCE_WINDOW);
            },
            SiteAnswer::Denied | SiteAnswer::Timeout => {},
        }
    }

    /// Allow `domain` for `session` from now on.
    pub async fn add_trusted_domain(&self, session: &str, domain: &str) {
        self.session_allowlist
            .write()
            .await
            .entry(session.to_string())
            .or_default()
            .insert(domain.to_lowercase());
    }

    /// Stop allowing `domain` for `session`.
    pub async fn remove_trusted_domain(&self, session: &str, domain: &str) {
        if let Some(domains) = self.session_allowlist.write().await.get_mut(session) {
            domains.remove(&domain.to_lowercase());
        }
    }

    /// The configured list, then the sites the session allowed.
    pub async fn list_trusted_domains(&self, session: &str) -> Vec<String> {
        let mut result: Vec<String> = self
            .config_allowlist
            .iter()
            .map(|p| match p {
                DomainPattern::Exact(d) => d.clone(),
                DomainPattern::WildcardSubdomain(d) => format!("*.{d}"),
                DomainPattern::Wildcard => "*".to_string(),
            })
            .collect();
        self.load_remembered(session).await;
        if let Some(domains) = self.session_allowlist.read().await.get(session) {
            for d in domains {
                if !result.contains(d) {
                    result.push(d.clone());
                }
            }
        }
        result
    }

    pub fn timeout(&self) -> Duration {
        self.timeout
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests;
