//! Review comments of a pull request, and replies posted by the agent.

use {
    anyhow::Result,
    serde::{Deserialize, Serialize},
};

use super::github::GithubClient;

/// Appended to what the agent posts, so its own replies never wake it again.
/// An HTML comment: GitHub does not render it.
pub const AGENT_MARKER: &str = "<!-- antre:agent -->";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CommentKind {
    /// On a line of the diff; answered in its thread.
    Inline,
    /// In the pull request's conversation.
    Conversation,
    /// The text of a submitted review.
    Review,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrComment {
    pub id: u64,
    pub kind: CommentKind,
    pub author: String,
    pub body: String,
    pub path: Option<String>,
    pub line: Option<u64>,
    pub url: String,
    pub created_at: String,
    /// The review asked for changes.
    pub changes_requested: bool,
}

impl PrComment {
    #[must_use]
    pub fn by_agent(&self) -> bool {
        self.body.contains(AGENT_MARKER)
    }
}

#[derive(Debug, Deserialize)]
struct ApiUser {
    login: String,
}

#[derive(Debug, Deserialize)]
struct ApiInlineComment {
    id: u64,
    user: Option<ApiUser>,
    #[serde(default)]
    body: String,
    path: Option<String>,
    line: Option<u64>,
    original_line: Option<u64>,
    html_url: String,
    created_at: String,
}

#[derive(Debug, Deserialize)]
struct ApiIssueComment {
    id: u64,
    user: Option<ApiUser>,
    #[serde(default)]
    body: String,
    html_url: String,
    created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum ReviewState {
    ChangesRequested,
    Commented,
    Approved,
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
struct ApiReview {
    id: u64,
    user: Option<ApiUser>,
    #[serde(default)]
    body: Option<String>,
    state: ReviewState,
    html_url: String,
    submitted_at: Option<String>,
}

fn author(user: Option<ApiUser>) -> String {
    user.map(|user| user.login)
        .unwrap_or_else(|| "ghost".into())
}

impl From<ApiInlineComment> for PrComment {
    fn from(comment: ApiInlineComment) -> Self {
        Self {
            id: comment.id,
            kind: CommentKind::Inline,
            author: author(comment.user),
            body: comment.body,
            path: comment.path,
            line: comment.line.or(comment.original_line),
            url: comment.html_url,
            created_at: comment.created_at,
            changes_requested: false,
        }
    }
}

impl From<ApiIssueComment> for PrComment {
    fn from(comment: ApiIssueComment) -> Self {
        Self {
            id: comment.id,
            kind: CommentKind::Conversation,
            author: author(comment.user),
            body: comment.body,
            path: None,
            line: None,
            url: comment.html_url,
            created_at: comment.created_at,
            changes_requested: false,
        }
    }
}

/// Where the reviewers stand, from each one's latest approving or
/// blocking review.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReviewDecision {
    Approved,
    ChangesRequested,
}

fn review_decision(reviews: &[ApiReview]) -> Option<ReviewDecision> {
    let mut latest: std::collections::HashMap<&str, ReviewState> = std::collections::HashMap::new();
    for review in reviews {
        if matches!(
            review.state,
            ReviewState::Approved | ReviewState::ChangesRequested
        ) {
            let reviewer = review
                .user
                .as_ref()
                .map_or("ghost", |user| user.login.as_str());
            latest.insert(reviewer, review.state);
        }
    }
    if latest
        .values()
        .any(|state| *state == ReviewState::ChangesRequested)
    {
        Some(ReviewDecision::ChangesRequested)
    } else if latest.values().any(|state| *state == ReviewState::Approved) {
        Some(ReviewDecision::Approved)
    } else {
        None
    }
}

/// A review counts as a comment when it says something or asks for
/// changes; a bare approval does not.
fn review_comment(review: ApiReview) -> Option<PrComment> {
    let body = review.body.unwrap_or_default();
    let changes_requested = matches!(review.state, ReviewState::ChangesRequested);
    let counts = changes_requested
        || (!body.trim().is_empty()
            && matches!(review.state, ReviewState::Commented | ReviewState::Approved));
    counts.then(|| PrComment {
        id: review.id,
        kind: CommentKind::Review,
        author: author(review.user),
        body,
        path: None,
        line: None,
        url: review.html_url,
        created_at: review.submitted_at.unwrap_or_default(),
        changes_requested,
    })
}

#[derive(Debug, Serialize)]
struct NewComment<'a> {
    body: &'a str,
}

/// The body the agent posts, marked as its own.
#[must_use]
pub fn agent_body(body: &str) -> String {
    format!("{}\n\n{AGENT_MARKER}", body.trim())
}

impl GithubClient {
    /// Inline comments, conversation comments and reviews, oldest first.
    pub async fn comments(&self, owner: &str, repo: &str, number: u64) -> Result<Vec<PrComment>> {
        Ok(self.comments_and_review(owner, repo, number).await?.0)
    }

    /// [`Self::comments`], with where the reviewers stand.
    pub async fn comments_and_review(
        &self,
        owner: &str,
        repo: &str,
        number: u64,
    ) -> Result<(Vec<PrComment>, Option<ReviewDecision>)> {
        let page = [("per_page", "100")];
        let inline = self.send::<Vec<ApiInlineComment>>(
            self.request(
                reqwest::Method::GET,
                &format!("/repos/{owner}/{repo}/pulls/{number}/comments"),
            )
            .query(&page),
        );
        let conversation = self.send::<Vec<ApiIssueComment>>(
            self.request(
                reqwest::Method::GET,
                &format!("/repos/{owner}/{repo}/issues/{number}/comments"),
            )
            .query(&page),
        );
        let reviews = self.send::<Vec<ApiReview>>(
            self.request(
                reqwest::Method::GET,
                &format!("/repos/{owner}/{repo}/pulls/{number}/reviews"),
            )
            .query(&page),
        );
        let (inline, conversation, reviews) = tokio::join!(inline, conversation, reviews);
        let mut all: Vec<PrComment> = inline?.into_iter().map(PrComment::from).collect();
        all.extend(conversation?.into_iter().map(PrComment::from));
        let reviews = reviews?;
        let decision = review_decision(&reviews);
        all.extend(reviews.into_iter().filter_map(review_comment));
        all.sort_by(|left, right| left.created_at.cmp(&right.created_at));
        Ok((all, decision))
    }

    /// Answer an inline comment in its thread, or the conversation when
    /// `in_reply_to` is `None`.
    pub async fn reply(
        &self,
        owner: &str,
        repo: &str,
        number: u64,
        in_reply_to: Option<u64>,
        body: &str,
    ) -> Result<String> {
        let body = agent_body(body);
        let path = match in_reply_to {
            Some(id) => format!("/repos/{owner}/{repo}/pulls/{number}/comments/{id}/replies"),
            None => format!("/repos/{owner}/{repo}/issues/{number}/comments"),
        };
        #[derive(Deserialize)]
        struct Created {
            html_url: String,
        }
        let created: Created = self
            .send(
                self.request(reqwest::Method::POST, &path)
                    .json(&NewComment { body: &body }),
            )
            .await?;
        Ok(created.html_url)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use {super::*, serde_json::json};

    #[test]
    fn api_comments_are_mapped() {
        let inline: ApiInlineComment = serde_json::from_value(json!({
            "id": 11, "user": { "login": "rev" }, "body": "rename this",
            "path": "src/lib.rs", "line": null, "original_line": 12,
            "html_url": "u", "created_at": "2026-12-01T10:00:00Z"
        }))
        .unwrap();
        let inline = PrComment::from(inline);
        assert_eq!(inline.kind, CommentKind::Inline);
        assert_eq!(inline.line, Some(12));
        assert_eq!(inline.path.as_deref(), Some("src/lib.rs"));

        let ghost: ApiIssueComment = serde_json::from_value(json!({
            "id": 12, "user": null, "body": "lgtm", "html_url": "u", "created_at": "t"
        }))
        .unwrap();
        assert_eq!(PrComment::from(ghost).author, "ghost");
    }

    #[test]
    fn only_reviews_with_something_to_act_on_count() {
        let review = |state: &str, body: &str| {
            review_comment(
                serde_json::from_value(json!({
                    "id": 1, "user": { "login": "rev" }, "body": body, "state": state,
                    "html_url": "u", "submitted_at": "t"
                }))
                .unwrap(),
            )
        };
        assert!(review("CHANGES_REQUESTED", "").unwrap().changes_requested);
        assert!(review("COMMENTED", "nit: typo").is_some());
        assert!(review("APPROVED", "").is_none());
        assert!(review("COMMENTED", "  ").is_none());
        assert!(review("DISMISSED", "old").is_none());
    }

    #[test]
    fn each_reviewer_counts_by_their_latest_decision() {
        let review = |login: &str, state: &str| -> ApiReview {
            serde_json::from_value(json!({
                "id": 1, "user": { "login": login }, "body": "", "state": state,
                "html_url": "u", "submitted_at": "t"
            }))
            .unwrap()
        };
        assert_eq!(review_decision(&[]), None);
        assert_eq!(review_decision(&[review("a", "COMMENTED")]), None);
        assert_eq!(
            review_decision(&[review("a", "CHANGES_REQUESTED"), review("a", "APPROVED")]),
            Some(ReviewDecision::Approved)
        );
        assert_eq!(
            review_decision(&[
                review("a", "APPROVED"),
                review("b", "CHANGES_REQUESTED"),
                review("b", "COMMENTED"),
            ]),
            Some(ReviewDecision::ChangesRequested)
        );
    }

    #[test]
    fn agent_replies_are_marked() {
        let body = agent_body(" Fixed in abc1234. ");
        assert_eq!(body, format!("Fixed in abc1234.\n\n{AGENT_MARKER}"));
        let comment = PrComment {
            id: 1,
            kind: CommentKind::Conversation,
            author: "me".into(),
            body,
            path: None,
            line: None,
            url: String::new(),
            created_at: String::new(),
            changes_requested: false,
        };
        assert!(comment.by_agent());
    }
}
