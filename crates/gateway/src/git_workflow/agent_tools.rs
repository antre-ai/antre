//! `git_push` and `pr_reply`: the agent's only ways to act outside the
//! machine on its session's pull request. Both go through the approval
//! reviewer as outward actions, so they follow the session's permission
//! mode: asked in default and accept-edits, judged by a model in auto, run
//! in bypass, refused in plan mode by the permission gate.

use std::sync::Arc;

use {
    antre_agents::tool_registry::AgentTool,
    antre_tools::{
        approval::{ApprovalDecision, ApprovalManager, ReviewKind},
        exec::ApprovalBroadcaster,
    },
    anyhow::{Context, Result, bail},
    async_trait::async_trait,
    serde::Deserialize,
    serde_json::{Value, json},
    tracing::info,
};

use {
    super::{
        github::GithubClient,
        repo::{SessionRepo, origin, push_session_branch, session_repo},
        token, watcher,
    },
    crate::{
        broadcast::{BroadcastOpts, broadcast},
        state::GatewayState,
    },
};

/// Characters of a reply shown in the approval prompt.
const REPLY_PREVIEW: usize = 300;

#[derive(Clone)]
struct Publisher {
    state: Arc<GatewayState>,
    approvals: Arc<ApprovalManager>,
    broadcaster: Arc<dyn ApprovalBroadcaster>,
}

impl Publisher {
    async fn approve(&self, session_key: &str, description: &str) -> Result<()> {
        match self
            .approvals
            .request_and_wait(
                ReviewKind::Publish,
                description,
                Some(session_key),
                Some(&self.broadcaster),
            )
            .await
        {
            ApprovalDecision::Approved => Ok(()),
            ApprovalDecision::Denied => bail!("the user declined: {description}"),
            ApprovalDecision::Timeout => bail!("approval timed out for: {description}"),
        }
    }

    async fn repo(&self, params: &Value) -> Result<(String, SessionRepo)> {
        let key = params
            .get("_session_key")
            .and_then(Value::as_str)
            .context("this tool needs a chat session")?
            .to_string();
        let repo = session_repo(&self.state, &key)
            .await
            .context("this session has no git repository")?;
        Ok((key, repo))
    }

    async fn changed(&self, session_key: &str, kind: &str) {
        broadcast(
            &self.state,
            "git",
            json!({ "sessionKey": session_key, "kind": kind }),
            BroadcastOpts::default(),
        )
        .await;
    }
}

pub struct GitPushTool(Publisher);

impl GitPushTool {
    #[must_use]
    pub fn new(
        state: Arc<GatewayState>,
        approvals: Arc<ApprovalManager>,
        broadcaster: Arc<dyn ApprovalBroadcaster>,
    ) -> Self {
        Self(Publisher {
            state,
            approvals,
            broadcaster,
        })
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct PushParams {
    force_with_lease: bool,
}

#[async_trait]
impl AgentTool for GitPushTool {
    fn name(&self) -> &str {
        "git_push"
    }

    fn description(&self) -> &str {
        "Push this session's branch to `origin` so its pull request updates. Commit first. \
         Shared branches (main, master, develop, trunk) are refused, and nothing is ever \
         merged. Set force_with_lease only after a rebase rewrote commits that were already \
         pushed. Like any outward action, the push may need the user's approval."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "force_with_lease": {
                    "type": "boolean",
                    "description": "Replace the remote branch after a rebase, only if nobody else pushed to it."
                }
            }
        })
    }

    async fn execute(&self, params: Value) -> Result<Value> {
        let (key, repo) = self.0.repo(&params).await?;
        let options: PushParams = serde_json::from_value(params.clone()).unwrap_or_default();
        let branch = antre_projects::git::session_branch(&repo.dir)
            .await
            .map_err(|error| anyhow::anyhow!(error.to_string()))?;
        let force = if options.force_with_lease {
            " --force-with-lease"
        } else {
            ""
        };
        self.0
            .approve(&key, &format!("git push{force} origin {branch}"))
            .await?;
        let pushed = push_session_branch(&self.0.state, &repo, options.force_with_lease)
            .await
            .map_err(anyhow::Error::msg)?;
        info!(session = %key, branch = %pushed, "the agent pushed the session branch");
        self.0.changed(&key, "push").await;
        Ok(json!({ "pushed": pushed }))
    }
}

pub struct PrReplyTool(Publisher);

impl PrReplyTool {
    #[must_use]
    pub fn new(
        state: Arc<GatewayState>,
        approvals: Arc<ApprovalManager>,
        broadcaster: Arc<dyn ApprovalBroadcaster>,
    ) -> Self {
        Self(Publisher {
            state,
            approvals,
            broadcaster,
        })
    }
}

#[derive(Debug, Deserialize)]
struct ReplyParams {
    body: String,
    #[serde(default)]
    comment_id: Option<u64>,
}

fn preview(body: &str) -> String {
    let body = body.trim();
    if body.chars().count() <= REPLY_PREVIEW {
        return body.to_string();
    }
    let mut cut: String = body.chars().take(REPLY_PREVIEW).collect();
    cut.push('…');
    cut
}

#[async_trait]
impl AgentTool for PrReplyTool {
    fn name(&self) -> &str {
        "pr_reply"
    }

    fn description(&self) -> &str {
        "Answer a review comment on this session's pull request: in the comment's thread \
         when comment_id (an inline comment id) is given, otherwise in the pull request's \
         conversation. Say what you changed, or why not. Like any outward action, the reply \
         may need the user's approval."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "required": ["body"],
            "properties": {
                "body": { "type": "string", "description": "The reply, in Markdown." },
                "comment_id": {
                    "type": "integer",
                    "description": "Id of the inline review comment to answer in its thread."
                }
            }
        })
    }

    async fn execute(&self, params: Value) -> Result<Value> {
        let (key, repo) = self.0.repo(&params).await?;
        let reply: ReplyParams = serde_json::from_value(params.clone())?;
        if reply.body.trim().is_empty() {
            bail!("the reply is empty");
        }
        let remote = origin(&repo)
            .await
            .context("the repository has no GitHub 'origin' remote")?;
        let token = token::resolve(&self.0.state, &remote.host).await.context(
            "no GitHub token: set GH_TOKEN in Settings › Environment variables, or run `gh auth login`",
        )?;
        let client = GithubClient::new(&remote.host, token)?;
        let number = match watcher::store() {
            Some(store) => store.get(&key).await?.map(|watch| watch.number),
            None => None,
        };
        let number = match number {
            Some(number) => number,
            None => {
                let branch = antre_projects::git::session_branch(&repo.dir)
                    .await
                    .map_err(|error| anyhow::anyhow!(error.to_string()))?;
                client
                    .find_pull(&remote.owner, &remote.repo, &branch)
                    .await?
                    .context("this session's branch has no pull request")?
                    .number
            },
        };
        let target = match reply.comment_id {
            Some(id) => format!("comment {id} on pull request #{number}"),
            None => format!("pull request #{number}"),
        };
        self.0
            .approve(
                &key,
                &format!("reply on {target}: {}", preview(&reply.body)),
            )
            .await?;
        let url = client
            .reply(
                &remote.owner,
                &remote.repo,
                number,
                reply.comment_id,
                &reply.body,
            )
            .await?;
        info!(session = %key, number, "the agent replied on the pull request");
        self.0.changed(&key, "pullRequest").await;
        Ok(json!({ "url": url }))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn replies_need_a_body_and_long_ones_are_cut_in_the_prompt() {
        assert!(serde_json::from_value::<ReplyParams>(json!({ "comment_id": 3 })).is_err());
        let reply: ReplyParams =
            serde_json::from_value(json!({ "body": "done", "comment_id": 3 })).unwrap();
        assert_eq!(reply.comment_id, Some(3));
        let long = "x".repeat(REPLY_PREVIEW + 10);
        assert_eq!(preview(&long).chars().count(), REPLY_PREVIEW + 1);
        assert_eq!(preview(" short "), "short");
        let push: PushParams = serde_json::from_value(json!({})).unwrap();
        assert!(!push.force_with_lease);
    }

    #[test]
    fn outward_actions_follow_the_permission_mode() {
        use {crate::permission_modes::mode_allows_prompt, antre_protocol::PermissionMode};
        assert_eq!(
            mode_allows_prompt(PermissionMode::Bypass, ReviewKind::Publish),
            Some(true)
        );
        for mode in [
            PermissionMode::Default,
            PermissionMode::AcceptEdits,
            PermissionMode::Auto,
        ] {
            assert_eq!(
                mode_allows_prompt(mode, ReviewKind::Publish),
                None,
                "{mode:?}"
            );
        }
        assert!(!crate::permission_modes::is_read_only("git_push"));
        assert!(!crate::permission_modes::is_read_only("pr_reply"));
    }
}
