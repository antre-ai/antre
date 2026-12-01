//! The few GitHub REST calls the session header needs: find or open the
//! branch's pull request and read its checks.

use std::time::Duration;

use {
    anyhow::{Context, Result, bail},
    secrecy::{ExposeSecret, SecretString},
    serde::{Deserialize, Serialize, de::DeserializeOwned},
};

use super::token::GITHUB_HOST;

const API_VERSION: &str = "2022-11-28";
const TIMEOUT: Duration = Duration::from_secs(20);

#[must_use]
pub fn api_base(host: &str) -> String {
    if host == GITHUB_HOST {
        "https://api.github.com".into()
    } else {
        format!("https://{host}/api/v3")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PrState {
    Open,
    Draft,
    Merged,
    Closed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u64,
    pub url: String,
    pub title: String,
    pub state: PrState,
    pub base: String,
    pub head_sha: String,
    /// GitHub found merge conflicts with the base branch. Only a single
    /// pull request read reports it; listings leave it false.
    pub conflicted: bool,
}

/// GitHub's `mergeable_state`; only `dirty` (conflicts) matters here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum MergeableState {
    Dirty,
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum ApiPrState {
    Open,
    Closed,
}

#[derive(Debug, Deserialize)]
struct ApiRef {
    #[serde(rename = "ref")]
    name: String,
    sha: String,
}

#[derive(Debug, Deserialize)]
struct ApiPull {
    number: u64,
    html_url: String,
    title: String,
    state: ApiPrState,
    #[serde(default)]
    draft: bool,
    merged_at: Option<String>,
    base: ApiRef,
    head: ApiRef,
    #[serde(default)]
    mergeable_state: Option<MergeableState>,
}

impl From<ApiPull> for PullRequest {
    fn from(pull: ApiPull) -> Self {
        let state = match (pull.state, pull.merged_at.is_some(), pull.draft) {
            (_, true, _) => PrState::Merged,
            (ApiPrState::Closed, false, _) => PrState::Closed,
            (ApiPrState::Open, false, true) => PrState::Draft,
            (ApiPrState::Open, false, false) => PrState::Open,
        };
        Self {
            number: pull.number,
            url: pull.html_url,
            title: pull.title,
            state,
            base: pull.base.name,
            head_sha: pull.head.sha,
            conflicted: pull.mergeable_state == Some(MergeableState::Dirty),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CheckState {
    Pending,
    Success,
    Failure,
    Neutral,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub name: String,
    pub state: CheckState,
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checks {
    /// `None` when the commit has no checks at all.
    pub state: Option<CheckState>,
    pub items: Vec<Check>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
enum RunStatus {
    Completed,
    #[serde(other)]
    Running,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
enum RunConclusion {
    Success,
    Neutral,
    Skipped,
    Stale,
    #[serde(other)]
    Failed,
}

#[derive(Debug, Deserialize)]
struct ApiCheckRun {
    name: String,
    status: RunStatus,
    conclusion: Option<RunConclusion>,
    html_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiCheckRuns {
    check_runs: Vec<ApiCheckRun>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum StatusState {
    Success,
    Pending,
    #[serde(other)]
    Failed,
}

#[derive(Debug, Deserialize)]
struct ApiStatus {
    context: String,
    state: StatusState,
    target_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiCombinedStatus {
    statuses: Vec<ApiStatus>,
}

fn check_runs(runs: ApiCheckRuns) -> impl Iterator<Item = Check> {
    runs.check_runs.into_iter().map(|run| {
        let state = match (run.status, run.conclusion) {
            (RunStatus::Running, _) | (RunStatus::Completed, None) => CheckState::Pending,
            (RunStatus::Completed, Some(RunConclusion::Success)) => CheckState::Success,
            (
                RunStatus::Completed,
                Some(RunConclusion::Neutral | RunConclusion::Skipped | RunConclusion::Stale),
            ) => CheckState::Neutral,
            (RunStatus::Completed, Some(RunConclusion::Failed)) => CheckState::Failure,
        };
        Check {
            name: run.name,
            state,
            url: run.html_url,
        }
    })
}

fn statuses(combined: ApiCombinedStatus) -> impl Iterator<Item = Check> {
    combined.statuses.into_iter().map(|status| Check {
        name: status.context,
        state: match status.state {
            StatusState::Success => CheckState::Success,
            StatusState::Pending => CheckState::Pending,
            StatusState::Failed => CheckState::Failure,
        },
        url: status.target_url,
    })
}

/// One failure fails the whole; otherwise anything still running keeps it
/// pending.
#[must_use]
pub fn summarize(items: Vec<Check>) -> Checks {
    let any = |wanted: CheckState| items.iter().any(|check| check.state == wanted);
    let state = if items.is_empty() {
        None
    } else if any(CheckState::Failure) {
        Some(CheckState::Failure)
    } else if any(CheckState::Pending) {
        Some(CheckState::Pending)
    } else if any(CheckState::Success) {
        Some(CheckState::Success)
    } else {
        Some(CheckState::Neutral)
    };
    Checks { state, items }
}

#[derive(Debug, Serialize)]
pub struct NewPullRequest<'a> {
    pub title: &'a str,
    pub body: &'a str,
    pub head: &'a str,
    pub base: &'a str,
    pub draft: bool,
}

pub struct GithubClient {
    http: reqwest::Client,
    api: String,
    token: SecretString,
}

impl GithubClient {
    pub fn new(host: &str, token: SecretString) -> Result<Self> {
        let http = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .user_agent(concat!("antre/", env!("CARGO_PKG_VERSION")))
            .build()?;
        Ok(Self {
            http,
            api: api_base(host),
            token,
        })
    }

    pub(super) fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, format!("{}{path}", self.api))
            .bearer_auth(self.token.expose_secret())
            .header(reqwest::header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", API_VERSION)
    }

    pub(super) async fn send<T: DeserializeOwned>(
        &self,
        request: reqwest::RequestBuilder,
    ) -> Result<T> {
        let response = request.send().await.context("GitHub request failed")?;
        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            let message = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|value| api_message(&value))
                .unwrap_or_else(|| status.to_string());
            bail!("GitHub answered {}: {message}", status.as_u16());
        }
        response.json().await.context("unexpected GitHub response")
    }

    /// The newest pull request whose head is `owner:branch`, in any state.
    pub async fn find_pull(
        &self,
        owner: &str,
        repo: &str,
        branch: &str,
    ) -> Result<Option<PullRequest>> {
        let head = format!("{owner}:{branch}");
        let pulls: Vec<ApiPull> = self
            .send(
                self.request(
                    reqwest::Method::GET,
                    &format!("/repos/{owner}/{repo}/pulls"),
                )
                .query(&[
                    ("head", head.as_str()),
                    ("state", "all"),
                    ("per_page", "1"),
                ]),
            )
            .await?;
        Ok(pulls.into_iter().next().map(PullRequest::from))
    }

    /// One pull request, with its merge state.
    pub async fn pull(&self, owner: &str, repo: &str, number: u64) -> Result<PullRequest> {
        let pull: ApiPull = self
            .send(self.request(
                reqwest::Method::GET,
                &format!("/repos/{owner}/{repo}/pulls/{number}"),
            ))
            .await?;
        Ok(pull.into())
    }

    pub async fn create_pull(
        &self,
        owner: &str,
        repo: &str,
        new: &NewPullRequest<'_>,
    ) -> Result<PullRequest> {
        let pull: ApiPull = self
            .send(
                self.request(
                    reqwest::Method::POST,
                    &format!("/repos/{owner}/{repo}/pulls"),
                )
                .json(new),
            )
            .await?;
        Ok(pull.into())
    }

    pub async fn checks(&self, owner: &str, repo: &str, sha: &str) -> Result<Checks> {
        let runs = self.send::<ApiCheckRuns>(
            self.request(
                reqwest::Method::GET,
                &format!("/repos/{owner}/{repo}/commits/{sha}/check-runs"),
            )
            .query(&[("per_page", "100")]),
        );
        let combined = self.send::<ApiCombinedStatus>(self.request(
            reqwest::Method::GET,
            &format!("/repos/{owner}/{repo}/commits/{sha}/status"),
        ));
        let (runs, combined) = tokio::join!(runs, combined);
        let mut items: Vec<Check> = check_runs(runs?).collect();
        items.extend(statuses(combined?));
        Ok(summarize(items))
    }
}

/// GitHub's error text, with the first validation error when there is one
/// ("A pull request already exists for …").
fn api_message(value: &serde_json::Value) -> Option<String> {
    let message = value.get("message")?.as_str()?.to_string();
    let detail = value
        .get("errors")
        .and_then(|errors| errors.get(0))
        .and_then(|error| error.get("message"))
        .and_then(serde_json::Value::as_str);
    Some(match detail {
        Some(detail) => format!("{message}: {detail}"),
        None => message,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {super::*, serde_json::json};

    fn pull(state: &str, draft: bool, merged: bool) -> PullRequest {
        serde_json::from_value::<ApiPull>(json!({
            "number": 7,
            "html_url": "https://github.com/o/r/pull/7",
            "title": "feat: x",
            "state": state,
            "draft": draft,
            "merged_at": merged.then_some("2026-11-30T10:00:00Z"),
            "base": { "ref": "main", "sha": "b" },
            "head": { "ref": "antre/s1", "sha": "h" },
            "mergeable_state": if merged { "unknown" } else { "dirty" },
        }))
        .unwrap()
        .into()
    }

    #[test]
    fn pull_request_states_are_mapped() {
        assert_eq!(pull("open", false, false).state, PrState::Open);
        assert_eq!(pull("open", true, false).state, PrState::Draft);
        assert_eq!(pull("closed", false, true).state, PrState::Merged);
        assert_eq!(pull("closed", false, false).state, PrState::Closed);
        let open = pull("open", false, false);
        assert_eq!((open.base.as_str(), open.head_sha.as_str()), ("main", "h"));
        assert!(open.conflicted);
        assert!(!pull("closed", false, true).conflicted);
    }

    #[test]
    fn checks_and_statuses_are_summarized() {
        let runs: ApiCheckRuns = serde_json::from_value(json!({ "total_count": 3, "check_runs": [
            { "name": "lint", "status": "completed", "conclusion": "success", "html_url": "u1" },
            { "name": "test", "status": "in_progress", "conclusion": null, "html_url": null },
            { "name": "docs", "status": "completed", "conclusion": "skipped", "html_url": null },
        ]}))
        .unwrap();
        let combined: ApiCombinedStatus =
            serde_json::from_value(json!({ "state": "success", "statuses": [
                { "context": "ci/legacy", "state": "success", "target_url": "u2" },
            ]}))
            .unwrap();
        let mut items: Vec<Check> = check_runs(runs).collect();
        items.extend(statuses(combined));
        let pending = summarize(items.clone());
        assert_eq!(pending.state, Some(CheckState::Pending));
        assert_eq!(pending.items[2].state, CheckState::Neutral);

        items[1].state = CheckState::Success;
        assert_eq!(summarize(items.clone()).state, Some(CheckState::Success));
        items.push(Check {
            name: "x".into(),
            state: CheckState::Failure,
            url: None,
        });
        assert_eq!(summarize(items).state, Some(CheckState::Failure));
        assert_eq!(summarize(Vec::new()).state, None);

        let cancelled: ApiCheckRuns = serde_json::from_value(json!({ "check_runs": [
            { "name": "a", "status": "completed", "conclusion": "cancelled" },
            { "name": "b", "status": "queued", "conclusion": null },
        ]}))
        .unwrap();
        let states: Vec<CheckState> = check_runs(cancelled).map(|check| check.state).collect();
        assert_eq!(states, vec![CheckState::Failure, CheckState::Pending]);
    }

    #[test]
    fn api_errors_keep_the_validation_detail() {
        let value = json!({ "message": "Validation Failed", "errors": [
            { "message": "A pull request already exists for o:antre/s1." }
        ]});
        assert_eq!(
            api_message(&value).unwrap(),
            "Validation Failed: A pull request already exists for o:antre/s1."
        );
        assert_eq!(api_base("github.com"), "https://api.github.com");
        assert_eq!(
            api_base("ghe.example.com"),
            "https://ghe.example.com/api/v3"
        );
    }
}
