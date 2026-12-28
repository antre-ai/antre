use std::{
    borrow::Cow,
    collections::{HashSet, VecDeque},
    sync::Arc,
    time::Duration,
};

use {
    crate::error::Error,
    regex::RegexSet,
    serde::{Deserialize, Serialize},
    time::OffsetDateTime,
    tokio::sync::{RwLock, oneshot},
    tracing::{debug, warn},
};

use crate::exec::ApprovalBroadcaster;

pub mod allowlist;
pub mod auto_review;

pub use {
    allowlist::{AllowlistStore, always_options},
    auto_review::{AutoReviewer, ReviewKind, ReviewRequest, ReviewVerdict},
};

use crate::Result;

/// Outcome of an approval request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ApprovalDecision {
    Approved,
    Denied,
    Timeout,
}

/// Approval mode.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[derive(Default)]
pub enum ApprovalMode {
    Off,
    #[default]
    OnMiss,
    Always,
}

impl ApprovalMode {
    /// Parse approval mode from config value.
    ///
    /// Accepts canonical values plus legacy aliases:
    /// - `on-miss` / `smart` -> `OnMiss`
    /// - `off` / `never` -> `Off`
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "off" | "never" => Some(Self::Off),
            "on-miss" | "on_miss" | "smart" => Some(Self::OnMiss),
            "always" => Some(Self::Always),
            _ => None,
        }
    }
}

/// Security level for exec commands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[derive(Default)]
pub enum SecurityLevel {
    Deny,
    #[default]
    Allowlist,
    Full,
}

impl SecurityLevel {
    /// Parse security level from config value.
    ///
    /// Accepts canonical values plus schema aliases:
    /// - `allowlist` -> `Allowlist`
    /// - `permissive` / `full` -> `Full`
    /// - `strict` / `deny` -> `Deny`
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "allowlist" => Some(Self::Allowlist),
            "permissive" | "full" => Some(Self::Full),
            "strict" | "deny" => Some(Self::Deny),
            _ => None,
        }
    }
}

/// Well-known safe binaries that don't need approval.
pub const SAFE_BINS: &[&str] = &[
    "cat",
    "echo",
    "printf",
    "head",
    "tail",
    "wc",
    "sort",
    "uniq",
    "cut",
    "tr",
    "grep",
    "egrep",
    "fgrep",
    "awk",
    "sed",
    "jq",
    "yq",
    "date",
    "cal",
    "ls",
    "pwd",
    "whoami",
    "hostname",
    "uname",
    "env",
    "printenv",
    "basename",
    "dirname",
    "realpath",
    "readlink",
    "diff",
    "comm",
    "paste",
    "tee",
    "xargs",
    "true",
    "false",
    "test",
    "[",
    "seq",
    "yes",
    "rev",
    "fold",
    "expand",
    "unexpand",
    "md5sum",
    "sha256sum",
    "sha1sum",
    "b2sum",
    "file",
    "stat",
    "du",
    "df",
    "free",
    "which",
    "type",
    "command",
];

/// Environment variable names that can hijack process execution.
///
/// Used by both `DANGEROUS_PATTERN_DEFS` (regex layer) and `extract_first_bin`
/// (semantic layer) for defense-in-depth against env-var prefix injection
/// (moltis-org/moltis#814).
const DANGEROUS_ENV_VARS: &[&str] = &[
    // Linux dynamic linker (LD_DEBUG excluded — diagnostic only, no code injection)
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "LD_AUDIT",
    "LD_CONFIG",
    // macOS dynamic linker
    "DYLD_INSERT_LIBRARIES",
    "DYLD_LIBRARY_PATH",
    "DYLD_FRAMEWORK_PATH",
    // PATH override
    "PATH",
    // Language runtimes
    "PYTHONPATH",
    "PYTHONSTARTUP",
    "NODE_OPTIONS",
    "NODE_PATH",
    "JAVA_TOOL_OPTIONS",
    "_JAVA_OPTIONS",
    "JDK_JAVA_OPTIONS",
    "PERL5OPT",
    "PERL5LIB",
    "RUBYOPT",
    "RUBYLIB",
    "CLASSPATH",
    // Shell startup (bare ENV excluded — only dangerous for sh/bash interactive
    // startup, too noisy for general use: ENV=test, ENV=production, etc.)
    "BASH_ENV",
    "ZDOTDIR",
];

/// Dangerous command patterns that force approval even when `approval_mode` is
/// off or `security_level` is full.  Each entry: `(regex_pattern, description)`.
static DANGEROUS_PATTERN_DEFS: &[(&str, &str)] = &[
    // Filesystem destruction
    (
        r"rm\s+(-\S*[rR]\S*\s+)*/(\s|$|\*)",
        "rm -r on filesystem root",
    ),
    (
        r"rm\s+(-\S*[rR]\S*\s+)+(~|\$HOME)",
        "rm -r on home directory",
    ),
    (r"\bmkfs\b", "make filesystem"),
    (
        r"\bdd\b.*\bif=/dev/(zero|urandom)\b",
        "disk overwrite with dd",
    ),
    (r":\(\)\s*\{.*\|.*&\s*\}\s*;", "fork bomb"),
    // Git destructive operations
    (r"git\s+reset\s+--hard", "git reset --hard"),
    (
        r"git\s+push\s+.*(-\S*f\S*|--force\b|--force-with-lease\b)",
        "git force push",
    ),
    (r"git\s+clean\s+(-\S*f)", "git clean with force"),
    (r"git\s+stash\s+(drop|clear)\b", "git stash drop/clear"),
    // Database destruction
    (
        r"(?i)\bDROP\s+(TABLE|DATABASE|SCHEMA)\b",
        "DROP TABLE/DATABASE",
    ),
    (r"(?i)\bTRUNCATE\b", "TRUNCATE"),
    // Container / infrastructure destruction
    (r"docker\s+system\s+prune", "docker system prune"),
    (r"kubectl\s+delete\s+namespace", "kubectl delete namespace"),
    (r"terraform\s+destroy", "terraform destroy"),
    // System-level danger
    (
        r"chmod\s+(-\S*R\S*\s+)*777\s+/",
        "recursive chmod 777 on root",
    ),
    // Inline environment variable injection (moltis-org/moltis#814).
    //
    // Anchored with `(?:^|[;&|]\s*)` so patterns only fire at command-start
    // positions (start of string, after `;`, `&`, `|`), not inside grep/sed
    // arguments like `grep PATH=/usr/bin .env`. Requires `=\S` (non-empty
    // value) to further reduce false positives.
    //
    // Chained assignments (`FOO=bar PATH=/evil cat`) are NOT caught here
    // because there is no separator between them — Layer 2 in
    // `extract_first_bin` handles that case instead. Subshell injection
    // (`sh -c "LD_PRELOAD=..."`) is covered by `sh`/`bash` not being safe
    // bins and requiring approval separately.
    (
        r"(?i)(?:^|[;&|]\s*)(LD_PRELOAD|LD_LIBRARY_PATH|LD_AUDIT|LD_CONFIG)=\S",
        "dangerous dynamic linker env var",
    ),
    (
        r"(?i)(?:^|[;&|]\s*)(DYLD_INSERT_LIBRARIES|DYLD_LIBRARY_PATH|DYLD_FRAMEWORK_PATH)=\S",
        "dangerous macOS dynamic linker env var",
    ),
    (r"(?i)(?:^|[;&|]\s*)PATH=\S", "PATH override"),
    (
        r"(?i)(?:^|[;&|]\s*)(PYTHONPATH|PYTHONSTARTUP|NODE_OPTIONS|NODE_PATH|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS)=\S",
        "dangerous language runtime env var",
    ),
    (
        r"(?i)(?:^|[;&|]\s*)(PERL5OPT|PERL5LIB|RUBYOPT|RUBYLIB|CLASSPATH)=\S",
        "dangerous language runtime env var",
    ),
    (
        r"(?i)(?:^|[;&|]\s*)(BASH_ENV|ZDOTDIR)=\S",
        "dangerous shell startup env var",
    ),
];

static DANGEROUS_SET: std::sync::LazyLock<RegexSet> = std::sync::LazyLock::new(|| {
    RegexSet::new(DANGEROUS_PATTERN_DEFS.iter().map(|(p, _)| *p))
        .unwrap_or_else(|e| panic!("built-in dangerous patterns must be valid regex: {e}"))
});

/// Check if a command matches any dangerous pattern.
/// Returns the description of the first matching pattern.
pub fn check_dangerous(command: &str) -> Option<&'static str> {
    let scan_command = strip_heredoc_bodies(command);
    DANGEROUS_SET
        .matches(scan_command.as_ref())
        .iter()
        .next()
        .map(|i| DANGEROUS_PATTERN_DEFS[i].1)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct HeredocDelimiter {
    marker: String,
    strip_tabs: bool,
}

fn strip_heredoc_bodies(command: &str) -> Cow<'_, str> {
    let mut stripped = String::new();
    let mut changed = false;
    let mut pending: VecDeque<HeredocDelimiter> = VecDeque::new();
    let mut omitted = String::new();

    for line in command.split_inclusive('\n') {
        let line_without_newline = line.trim_end_matches('\n');

        if let Some(delimiter) = pending.front() {
            let candidate = if delimiter.strip_tabs {
                line_without_newline.trim_start_matches('\t')
            } else {
                line_without_newline
            };
            if candidate == delimiter.marker {
                pending.pop_front();
                if pending.is_empty() {
                    omitted.clear();
                }
            } else {
                omitted.push_str(line);
            }
            changed = true;
            continue;
        }

        stripped.push_str(line);
        let mut delimiters = heredoc_delimiters(line_without_newline);
        if !delimiters.is_empty() {
            changed = true;
            pending.extend(delimiters.drain(..));
        }
    }

    if !pending.is_empty() {
        stripped.push_str(&omitted);
    }

    if changed {
        Cow::Owned(stripped)
    } else {
        Cow::Borrowed(command)
    }
}

fn heredoc_delimiters(line: &str) -> Vec<HeredocDelimiter> {
    let chars: Vec<char> = line.chars().collect();
    let mut delimiters = Vec::new();
    let mut i = 0;
    let mut in_single = false;
    let mut in_double = false;

    while i < chars.len() {
        match chars[i] {
            '\'' if !in_double => {
                in_single = !in_single;
                i += 1;
            },
            '"' if !in_single => {
                in_double = !in_double;
                i += 1;
            },
            '\\' if !in_single => {
                i = (i + 2).min(chars.len());
            },
            '<' if !in_single && !in_double && chars.get(i + 1) == Some(&'<') => {
                if chars.get(i + 2) == Some(&'<') {
                    i += 3;
                    continue;
                }

                i += 2;
                let strip_tabs = chars.get(i) == Some(&'-');
                if strip_tabs {
                    i += 1;
                }
                while chars.get(i).is_some_and(|c| c.is_whitespace()) {
                    i += 1;
                }
                if let Some(marker) = parse_heredoc_marker(&chars, &mut i) {
                    delimiters.push(HeredocDelimiter { marker, strip_tabs });
                }
            },
            _ => {
                i += 1;
            },
        }
    }

    delimiters
}

fn parse_heredoc_marker(chars: &[char], i: &mut usize) -> Option<String> {
    let mut marker = String::new();
    let mut in_single = false;
    let mut in_double = false;

    while let Some(&c) = chars.get(*i) {
        if !in_single && !in_double && (c.is_whitespace() || matches!(c, ';' | '&' | '|')) {
            break;
        }

        match c {
            '\'' if !in_double => {
                in_single = !in_single;
                *i += 1;
            },
            '"' if !in_single => {
                in_double = !in_double;
                *i += 1;
            },
            '\\' if !in_single => {
                *i += 1;
                if let Some(&escaped) = chars.get(*i) {
                    marker.push(escaped);
                    *i += 1;
                }
            },
            _ => {
                marker.push(c);
                *i += 1;
            },
        }
    }

    if marker.is_empty() {
        None
    } else {
        Some(marker)
    }
}

/// Extract the first command/binary from a shell command string.
///
/// Returns `None` when the command is empty **or** when a leading env-var
/// assignment uses a dangerous variable name (see [`DANGEROUS_ENV_VARS`]).
/// This prevents attackers from smuggling `LD_PRELOAD=… cat /file` through the
/// safe-bin / allowlist path (moltis-org/moltis#814).
///
/// **Limitation:** Quoted tokens like `"LD_PRELOAD=/evil.so" cat /file` will
/// not be caught here because `split_once('=')` sees key `"LD_PRELOAD` (with
/// a leading `"`). The anchored regex layer (Layer 1) also does not match
/// this case. In practice this is not exploitable: shells treat the quoted
/// string as a command name, not an assignment. Subshell wrappers like
/// `sh -c "LD_PRELOAD=..."` are covered by `sh` not being a safe bin.
fn extract_first_bin(command: &str) -> Option<&str> {
    let trimmed = command.trim();
    // Skip env var assignments at the start (e.g. `FOO=bar cmd`).
    let mut parts = trimmed.split_whitespace();
    for part in parts.by_ref() {
        if let Some((key, _)) = part.split_once('=') {
            // Dangerous env-var prefix — refuse to extract a binary so the
            // caller falls through to the approval / denial path.
            if DANGEROUS_ENV_VARS
                .iter()
                .any(|d| d.eq_ignore_ascii_case(key))
            {
                return None;
            }
        } else {
            // Strip path prefix (e.g. `/usr/bin/jq` → `jq`).
            return Some(part.rsplit('/').next().unwrap_or(part));
        }
    }
    None
}

/// Check if a command is on the safe bins list.
pub fn is_safe_command(command: &str) -> bool {
    if let Some(bin) = extract_first_bin(command) {
        SAFE_BINS.contains(&bin)
    } else {
        false
    }
}

/// Check if a command matches any pattern in an allowlist.
pub fn matches_allowlist(command: &str, allowlist: &[String]) -> bool {
    let bin = extract_first_bin(command);
    let bin_name = bin.unwrap_or("");
    let exact = command.trim();
    for pattern in allowlist {
        if pattern == "*" || pattern == exact {
            return true;
        }
        if pattern == bin_name {
            return true;
        }
        // Prefix match with wildcard.
        if pattern.ends_with('*') {
            let prefix = &pattern[..pattern.len() - 1];
            // Only match against the raw command string when we extracted a
            // valid binary. When extract_first_bin returned None (dangerous
            // env-var prefix), raw-string matching would let chained
            // assignments like `MY_APP=1 LD_PRELOAD=/evil.so cat` bypass
            // the env-var protection (moltis-org/moltis#814).
            if bin_name.starts_with(prefix) || (bin.is_some() && command.starts_with(prefix)) {
                return true;
            }
        }
    }
    false
}

/// Pending approval request waiting for gateway resolution.
struct PendingApproval {
    command: String,
    reason: Option<String>,
    session_key: Option<String>,
    expires_at_ms: u64,
    tx: oneshot::Sender<ApprovalDecision>,
    /// "Always allow" adds an entry to the allowlist. False for requests
    /// whose caller remembers the answer itself (MCP tools, sites).
    remember_command: bool,
    site: Option<String>,
}

/// Serializable summary of a pending approval request.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingApprovalView {
    pub id: String,
    pub command: String,
    /// Why the auto mode sent this call to the user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_key: Option<String>,
    /// Unix epoch milliseconds after which the request times out.
    #[serde(default)]
    pub expires_at_ms: u64,
    /// Entries "always allow" may store, exact command first. Empty when
    /// the request can only be allowed once.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub always_options: Vec<String>,
    /// `host:port` when the sandbox asks to reach a site outside the list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub site: Option<String>,
}

fn now_epoch_ms() -> u64 {
    u64::try_from(OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000).unwrap_or(0)
}

/// The approval manager handles approval flow for exec commands.
pub struct ApprovalManager {
    pub mode: ApprovalMode,
    pub security_level: SecurityLevel,
    pub timeout: Duration,
    /// `tools.exec.allowlist`, plus the entries chosen with "always allow".
    allowlist: RwLock<Vec<String>>,
    allowlist_store: Option<Arc<dyn AllowlistStore>>,
    pending: Arc<RwLock<std::collections::HashMap<String, PendingApproval>>>,
    auto_reviewer: std::sync::OnceLock<Arc<dyn AutoReviewer>>,
    /// Ids of external requests answered with "always allow", until their
    /// caller collects them with [`Self::take_always`].
    always_answers: Arc<RwLock<HashSet<String>>>,
}

/// What the auto mode decided before a human is asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AutoOutcome {
    Approved,
    /// Ask the user; `reason` is set when the reviewer flagged the call.
    Ask {
        reason: Option<String>,
    },
}

impl Default for ApprovalManager {
    fn default() -> Self {
        Self {
            mode: ApprovalMode::OnMiss,
            security_level: SecurityLevel::Allowlist,
            timeout: Duration::from_secs(120),
            allowlist: RwLock::new(Vec::new()),
            allowlist_store: None,
            pending: Arc::new(RwLock::new(std::collections::HashMap::new())),
            auto_reviewer: std::sync::OnceLock::new(),
            always_answers: Arc::new(RwLock::new(HashSet::new())),
        }
    }
}

impl ApprovalManager {
    /// Start from the configured `tools.exec.allowlist`.
    #[must_use]
    pub fn with_allowlist(mut self, allowlist: Vec<String>) -> Self {
        self.allowlist = RwLock::new(allowlist);
        self
    }

    /// Persist "always allow" entries and revocations through `store`.
    #[must_use]
    pub fn with_allowlist_store(mut self, store: Arc<dyn AllowlistStore>) -> Self {
        self.allowlist_store = Some(store);
        self
    }

    /// The allowlist in effect, in the order entries were added.
    pub async fn allowlist(&self) -> Vec<String> {
        self.allowlist.read().await.clone()
    }

    /// Add `entry` to the allowlist and persist it. Returns false when it
    /// was already there.
    pub async fn allow_always(&self, entry: &str) -> Result<bool> {
        let entry = entry.trim();
        if entry.is_empty() {
            return Err(Error::message("allowlist entry is empty"));
        }
        let mut allowlist = self.allowlist.write().await;
        if allowlist.iter().any(|existing| existing == entry) {
            return Ok(false);
        }
        if let Some(store) = &self.allowlist_store {
            store.add(entry).await?;
        }
        allowlist.push(entry.to_string());
        Ok(true)
    }

    /// Remove `entry` from the allowlist and persist the removal. Returns
    /// false when it was not there.
    pub async fn revoke(&self, entry: &str) -> Result<bool> {
        let mut allowlist = self.allowlist.write().await;
        let Some(index) = allowlist.iter().position(|existing| existing == entry) else {
            return Ok(false);
        };
        if let Some(store) = &self.allowlist_store {
            store.remove(entry).await?;
        }
        allowlist.remove(index);
        Ok(true)
    }

    /// Install the reviewer the auto permission mode consults. Set once at
    /// startup; later calls are ignored.
    pub fn set_auto_reviewer(&self, reviewer: Arc<dyn AutoReviewer>) {
        let _ = self.auto_reviewer.set(reviewer);
    }

    /// Let the auto mode decide a call that would ask the user. Commands that
    /// match a dangerous pattern always go to the user, and so does any call
    /// the reviewer cannot judge.
    pub async fn auto_review(
        &self,
        kind: ReviewKind,
        description: &str,
        session_key: Option<&str>,
    ) -> AutoOutcome {
        let Some(reviewer) = self.auto_reviewer.get() else {
            return AutoOutcome::Ask { reason: None };
        };
        if kind == ReviewKind::Command && check_dangerous(description).is_some() {
            return AutoOutcome::Ask { reason: None };
        }
        let request = ReviewRequest {
            kind,
            description,
            session_key,
        };
        match reviewer.review(request).await {
            None => AutoOutcome::Ask { reason: None },
            Some(ReviewVerdict::Allow) => {
                debug!(
                    kind = kind.label(),
                    session_key, "auto mode allowed the call"
                );
                AutoOutcome::Approved
            },
            Some(ReviewVerdict::Ask { reason }) => AutoOutcome::Ask {
                reason: Some(reason),
            },
        }
    }

    /// Create a request, announce it, wait for the decision and announce the
    /// outcome. The auto mode may decide first. A timed-out request is dropped
    /// from the pending set so it no longer shows up in `pending_requests`.
    pub async fn request_and_wait(
        &self,
        kind: ReviewKind,
        command: &str,
        session_key: Option<&str>,
        broadcaster: Option<&Arc<dyn ApprovalBroadcaster>>,
    ) -> ApprovalDecision {
        let reason = match self.auto_review(kind, command, session_key).await {
            AutoOutcome::Approved => return ApprovalDecision::Approved,
            AutoOutcome::Ask { reason } => reason,
        };
        let (request_id, receiver) = self
            .create_request_with_reason(command, session_key, reason.clone())
            .await;
        let expires_at_ms = self
            .pending
            .read()
            .await
            .get(&request_id)
            .map(|pending| pending.expires_at_ms)
            .unwrap_or_default();
        let view = PendingApprovalView {
            id: request_id.clone(),
            command: command.to_string(),
            reason,
            session_key: session_key.map(str::to_string),
            expires_at_ms,
            always_options: always_options(command),
            site: None,
        };
        if let Some(broadcaster) = broadcaster
            && let Err(error) = broadcaster.broadcast_pending(&view).await
        {
            warn!(%error, "failed to broadcast approval request");
        }

        let decision = self.wait_for_decision(receiver).await;
        if decision == ApprovalDecision::Timeout {
            self.pending.write().await.remove(&request_id);
        }
        if let Some(broadcaster) = broadcaster
            && let Err(error) = broadcaster
                .broadcast_resolved(&request_id, &decision, session_key)
                .await
        {
            warn!(%error, "failed to broadcast approval resolution");
        }
        decision
    }

    /// Decide whether a command needs approval.
    /// Returns Ok(()) if the command can proceed, Err if denied.
    pub async fn check_command(&self, command: &str) -> Result<ApprovalAction> {
        let allowlist = self.allowlist.read().await;
        // Safety floor: dangerous patterns are blocked unless explicitly
        // allowlisted. In OnMiss/Always mode we escalate to NeedsApproval so a
        // human can gate. In Off mode there is no human approver to wait on,
        // so the only safe outcome is to deny — otherwise the agent would hang
        // on `NeedsApproval` forever in headless deployments (moltis-org/moltis#654).
        if let Some(desc) = check_dangerous(command) {
            if !matches_allowlist(command, &allowlist) {
                if self.mode == ApprovalMode::Off {
                    warn!(
                        command,
                        pattern = %desc,
                        "dangerous command denied in approval_mode=off",
                    );
                    return Err(Error::message(format!(
                        "exec denied: dangerous command pattern '{desc}' (approval_mode=off): \
                         {command}"
                    )));
                }
                warn!(command, pattern = %desc, "dangerous command detected, forcing approval");
                return Ok(ApprovalAction::NeedsApproval);
            }
            debug!(command, pattern = %desc, "dangerous command allowed by explicit allowlist");
        }

        // Safety floor layer 2: catch dangerous env-var prefixes that the
        // anchored regex missed (e.g. chained assignments like
        // `FOO=bar LD_PRELOAD=/evil.so cat`). Same deny/escalate logic as
        // the regex layer above (moltis-org/moltis#814).
        if !command.trim().is_empty() && extract_first_bin(command).is_none() {
            if !matches_allowlist(command, &allowlist) {
                if self.mode == ApprovalMode::Off {
                    warn!(
                        command,
                        "dangerous env-var prefix denied in approval_mode=off",
                    );
                    return Err(Error::message(format!(
                        "exec denied: dangerous env-var prefix (approval_mode=off): {command}"
                    )));
                }
                warn!(
                    command,
                    "dangerous env-var prefix detected, forcing approval"
                );
                return Ok(ApprovalAction::NeedsApproval);
            }
            debug!(
                command,
                "dangerous env-var prefix allowed by explicit allowlist"
            );
        }

        match self.security_level {
            SecurityLevel::Deny => {
                return Err(Error::message("exec denied: security level is 'deny'"));
            },
            SecurityLevel::Full => return Ok(ApprovalAction::Proceed),
            SecurityLevel::Allowlist => {},
        }

        match self.mode {
            ApprovalMode::Off => {
                // With an empty allowlist, Off mode is unrestricted (preserves
                // historical behavior for deployments that never configured a list).
                // With a non-empty allowlist, the list is authoritative: the user
                // explicitly asked for enforcement, and there is no human to prompt
                // in headless deployments — non-matches must be denied, not silently
                // proceeded (moltis-org/moltis#654).
                if allowlist.is_empty() {
                    return Ok(ApprovalAction::Proceed);
                }
                if matches_allowlist(command, &allowlist) {
                    return Ok(ApprovalAction::Proceed);
                }
                if is_safe_command(command) {
                    // Safe bins bypass the explicit allowlist so operators don't
                    // have to enumerate common read-only utilities. Emit a warn
                    // so strict-posture operators can detect the gap at runtime
                    // (they can `grep safe-bin` their logs to audit, or file a
                    // follow-up for an opt-in strict mode that gates safe bins).
                    warn!(
                        command,
                        "exec safe-bin bypassed non-empty allowlist in approval_mode=off",
                    );
                    return Ok(ApprovalAction::Proceed);
                }
                Err(Error::message(format!(
                    "exec denied: command not in allowlist (approval_mode=off): {command}"
                )))
            },
            ApprovalMode::Always => Ok(ApprovalAction::NeedsApproval),
            ApprovalMode::OnMiss => {
                // Check safe bins.
                if is_safe_command(command) {
                    return Ok(ApprovalAction::Proceed);
                }
                if matches_allowlist(command, &allowlist) {
                    return Ok(ApprovalAction::Proceed);
                }
                Ok(ApprovalAction::NeedsApproval)
            },
        }
    }

    /// Register a pending approval request. Returns an ID and a receiver for the decision.
    pub async fn create_request(
        &self,
        command: &str,
        session_key: Option<&str>,
    ) -> (String, oneshot::Receiver<ApprovalDecision>) {
        self.create_request_with_reason(command, session_key, None)
            .await
    }

    /// Like [`Self::create_request`], keeping why the auto mode asked.
    pub async fn create_request_with_reason(
        &self,
        command: &str,
        session_key: Option<&str>,
        reason: Option<String>,
    ) -> (String, oneshot::Receiver<ApprovalDecision>) {
        self.create_request_inner(command, session_key, reason, true, None)
            .await
    }

    /// Register a request whose "always allow" answer the caller remembers
    /// itself: the description is not added to the approved commands, and
    /// [`Self::take_always`] tells whether "always allow" was chosen.
    pub async fn create_external_request(
        &self,
        description: &str,
        session_key: Option<&str>,
        reason: Option<String>,
    ) -> (String, oneshot::Receiver<ApprovalDecision>) {
        self.create_request_inner(description, session_key, reason, false, None)
            .await
    }

    /// Ask the user whether the sandbox of `session_key` may reach `site`
    /// (`host:port`), outside the configured list. Returns the decision and
    /// whether it was "always allow", which the caller remembers.
    pub async fn request_site_and_wait(
        &self,
        site: &str,
        session_key: &str,
        reason: Option<String>,
        broadcaster: &Arc<dyn ApprovalBroadcaster>,
    ) -> (ApprovalDecision, bool) {
        let description = format!("open {site} from the sandbox");
        let (request_id, receiver) = self
            .create_request_inner(
                &description,
                Some(session_key),
                reason.clone(),
                false,
                Some(site.to_string()),
            )
            .await;
        let expires_at_ms = self
            .pending
            .read()
            .await
            .get(&request_id)
            .map(|pending| pending.expires_at_ms)
            .unwrap_or_default();
        let view = PendingApprovalView {
            id: request_id.clone(),
            command: description.clone(),
            reason,
            session_key: Some(session_key.to_string()),
            expires_at_ms,
            always_options: vec![description],
            site: Some(site.to_string()),
        };
        if let Err(error) = broadcaster.broadcast_pending(&view).await {
            warn!(%error, "failed to broadcast site approval request");
        }
        let decision = self.wait_for_decision(receiver).await;
        if decision == ApprovalDecision::Timeout {
            self.pending.write().await.remove(&request_id);
        }
        let always = self.take_always(&request_id).await;
        if let Err(error) = broadcaster
            .broadcast_resolved(&request_id, &decision, Some(session_key))
            .await
        {
            warn!(%error, "failed to broadcast site approval resolution");
        }
        (decision, always)
    }

    /// Whether the external request `id` was approved with "always allow".
    /// Answers once per request.
    pub async fn take_always(&self, id: &str) -> bool {
        self.always_answers.write().await.remove(id)
    }

    async fn create_request_inner(
        &self,
        command: &str,
        session_key: Option<&str>,
        reason: Option<String>,
        remember_command: bool,
        site: Option<String>,
    ) -> (String, oneshot::Receiver<ApprovalDecision>) {
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        let timeout_ms = u64::try_from(self.timeout.as_millis()).unwrap_or(u64::MAX);
        self.pending
            .write()
            .await
            .insert(id.clone(), PendingApproval {
                command: command.to_string(),
                reason,
                session_key: session_key.map(str::to_string),
                expires_at_ms: now_epoch_ms().saturating_add(timeout_ms),
                tx,
                remember_command,
                site,
            });
        debug!(id = %id, command, session_key, "approval request created");
        (id, rx)
    }

    /// Resolve a pending approval request. With `always`, an approval also
    /// stores that allowlist entry when it is one of the request's
    /// [`always_options`], or else the exact command: older clients send any
    /// value as a flag. Returns whether "always allow" was recorded.
    pub async fn resolve(
        &self,
        id: &str,
        decision: ApprovalDecision,
        always: Option<&str>,
    ) -> bool {
        let Some(pending) = self.pending.write().await.remove(id) else {
            warn!(id, "approval resolve: no pending request");
            return false;
        };
        let remembered = match always {
            Some(_) if decision != ApprovalDecision::Approved => false,
            None => false,
            Some(_) if !pending.remember_command => {
                self.always_answers.write().await.insert(id.to_string());
                true
            },
            Some(entry) => self.remember_entry(&pending.command, entry).await,
        };
        let _ = pending.tx.send(decision);
        debug!(id, remembered, "approval resolved");
        remembered
    }

    async fn remember_entry(&self, command: &str, entry: &str) -> bool {
        let options = always_options(command);
        let Some(entry) = options
            .iter()
            .find(|option| option.as_str() == entry)
            .or_else(|| options.first())
        else {
            warn!(command, "command cannot be always-allowed; allowed once");
            return false;
        };
        match self.allow_always(entry).await {
            Ok(_) => true,
            Err(error) => {
                warn!(%error, entry, "failed to store always-allow entry; allowed once");
                false
            },
        }
    }

    /// Return the IDs of all pending approval requests.
    pub async fn pending_ids(&self) -> Vec<String> {
        let mut ids: Vec<_> = self.pending.read().await.keys().cloned().collect();
        ids.sort();
        ids
    }

    /// Return summaries of all pending approval requests.
    pub async fn pending_requests(&self) -> Vec<PendingApprovalView> {
        let mut requests: Vec<_> = self
            .pending
            .read()
            .await
            .iter()
            .map(|(id, pending)| PendingApprovalView {
                id: id.clone(),
                command: pending.command.clone(),
                reason: pending.reason.clone(),
                session_key: pending.session_key.clone(),
                expires_at_ms: pending.expires_at_ms,
                always_options: if pending.remember_command {
                    always_options(&pending.command)
                } else {
                    vec![pending.command.clone()]
                },
                site: pending.site.clone(),
            })
            .collect();
        requests.sort_by(|left, right| left.id.cmp(&right.id));
        requests
    }

    /// Return summaries of pending approval requests scoped to a session.
    pub async fn pending_requests_for_session(
        &self,
        session_key: &str,
    ) -> Vec<PendingApprovalView> {
        self.pending_requests()
            .await
            .into_iter()
            .filter(|request| request.session_key.as_deref() == Some(session_key))
            .collect()
    }

    /// Wait for an approval decision with timeout.
    pub async fn wait_for_decision(
        &self,
        rx: oneshot::Receiver<ApprovalDecision>,
    ) -> ApprovalDecision {
        match tokio::time::timeout(self.timeout, rx).await {
            Ok(Ok(decision)) => decision,
            Ok(Err(_)) => {
                warn!("approval channel closed");
                ApprovalDecision::Denied
            },
            Err(_) => {
                warn!("approval timed out");
                ApprovalDecision::Timeout
            },
        }
    }
}

/// Action to take after checking approval.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApprovalAction {
    Proceed,
    NeedsApproval,
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests;
