//! Commit messages and pull request descriptions drafted by the session's
//! model, for the user to edit before anything is committed or published.

use std::sync::Arc;

use {
    antre_agents::model::{ChatMessage, LlmProvider, UserContent},
    anyhow::{Result, bail},
    serde::{Deserialize, Serialize},
};

use crate::state::GatewayState;

/// Diff bytes sent to the model.
pub const MAX_DIFF_BYTES: usize = 48 * 1024;
const MAX_REQUESTS: usize = 6;
const MAX_REQUEST_CHARS: usize = 600;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DraftKind {
    #[default]
    Commit,
    PullRequest,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    /// Commit subject or pull request title.
    pub title: String,
    pub body: String,
}

/// What the model sees: the user's recent requests in this session, the
/// repository's commit style and the diff.
#[derive(Debug, Default)]
pub struct DraftInput {
    pub requests: Vec<String>,
    pub recent_subjects: String,
    pub commits: String,
    pub diff: String,
}

fn instructions(kind: DraftKind) -> &'static str {
    match kind {
        DraftKind::Commit => {
            "You write the git commit message for the staged changes below. Reply with the \
             message only, no code fence: a subject line of at most 72 characters (follow the \
             style of the recent commits, e.g. conventional commits), a blank line, then a short \
             body that explains why the change was made. Write in English."
        },
        DraftKind::PullRequest => {
            "You write the pull request for the branch below. Reply with the pull request only, \
             no code fence: a title line of at most 72 characters (follow the style of the recent \
             commits), a blank line, then a Markdown body with a `## Summary` section (what \
             changed and why) and a `## Testing` section (how it was verified). Write in English."
        },
    }
}

#[must_use]
pub fn prompt(kind: DraftKind, input: &DraftInput) -> Vec<ChatMessage> {
    let mut context = String::new();
    if !input.requests.is_empty() {
        context.push_str("What the user asked for in this session:\n");
        for request in &input.requests {
            context.push_str("- ");
            context.push_str(request);
            context.push('\n');
        }
        context.push('\n');
    }
    if !input.recent_subjects.trim().is_empty() {
        context.push_str("Recent commit subjects in this repository:\n");
        context.push_str(input.recent_subjects.trim());
        context.push_str("\n\n");
    }
    if !input.commits.trim().is_empty() {
        context.push_str("Commits on the branch:\n");
        context.push_str(input.commits.trim());
        context.push_str("\n\n");
    }
    context.push_str("Diff:\n");
    context.push_str(&input.diff);
    vec![
        ChatMessage::system(instructions(kind)),
        ChatMessage::user(context),
    ]
}

/// Split the model's reply into a title line and a body, dropping a code
/// fence some models add anyway.
#[must_use]
pub fn parse_draft(reply: &str) -> Option<Draft> {
    let lines: Vec<&str> = reply
        .trim()
        .lines()
        .filter(|line| !line.trim_start().starts_with("```"))
        .collect();
    let mut rest = lines.iter().skip_while(|line| line.trim().is_empty());
    let title = rest
        .next()?
        .trim()
        .trim_start_matches('#')
        .trim()
        .trim_matches('"')
        .to_string();
    if title.is_empty() {
        return None;
    }
    let body = rest
        .copied()
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string();
    Some(Draft { title, body })
}

/// The user's last text messages in the session, newest last.
pub async fn recent_requests(state: &GatewayState, session_key: &str) -> Vec<String> {
    let Some(store) = state.services.session_store.as_ref() else {
        return Vec::new();
    };
    let Ok(history) = store.read(session_key).await else {
        return Vec::new();
    };
    let messages = antre_agents::model::values_to_chat_messages_with_tool_result_limit(
        &history,
        state.config().tools.max_tool_result_bytes,
    );
    let mut requests: Vec<String> = messages
        .iter()
        .rev()
        .filter_map(|message| match message {
            ChatMessage::User {
                content: UserContent::Text(text),
                ..
            } if !text.trim().is_empty() => {
                Some(text.trim().chars().take(MAX_REQUEST_CHARS).collect())
            },
            _ => None,
        })
        .take(MAX_REQUESTS)
        .collect();
    requests.reverse();
    requests
}

/// The session's own model, else the first available one.
async fn provider(state: &GatewayState, session_key: &str) -> Option<Arc<dyn LlmProvider>> {
    let model = match state.services.session_metadata.as_ref() {
        Some(metadata) => metadata
            .get(session_key)
            .await
            .and_then(|entry| entry.model),
        None => None,
    };
    let inner = state.inner.read().await;
    let registry = inner.llm_providers.as_ref()?.read().await;
    model
        .as_deref()
        .and_then(|id| registry.get(id))
        .or_else(|| registry.first())
}

pub async fn draft(
    state: &GatewayState,
    session_key: &str,
    kind: DraftKind,
    input: &DraftInput,
) -> Result<Draft> {
    let Some(provider) = provider(state, session_key).await else {
        bail!("no model is available to draft the message");
    };
    let response = provider.complete(&prompt(kind, input), &[]).await?;
    let reply = response.text.unwrap_or_default();
    match parse_draft(&reply) {
        Some(draft) => Ok(draft),
        None => bail!("the model returned an empty draft"),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn drafts_are_split_into_title_and_body() {
        let draft =
            parse_draft("```\nfeat(web): add the git bar\n\nShows the branch.\n```\n").unwrap();
        assert_eq!(draft.title, "feat(web): add the git bar");
        assert_eq!(draft.body, "Shows the branch.");
        let pr = parse_draft("\n# \"Add the git bar\"\n\n## Summary\n- x\n").unwrap();
        assert_eq!(pr.title, "Add the git bar");
        assert_eq!(pr.body, "## Summary\n- x");
        assert!(parse_draft("  \n```\n```").is_none());
    }

    #[test]
    fn the_prompt_carries_requests_style_and_diff() {
        let input = DraftInput {
            requests: vec!["fix the login".into()],
            recent_subjects: "fix(auth): a\nfeat(web): b\n".into(),
            commits: String::new(),
            diff: "+line".into(),
        };
        let messages = prompt(DraftKind::Commit, &input);
        assert_eq!(messages.len(), 2);
        let ChatMessage::User {
            content: UserContent::Text(text),
            ..
        } = &messages[1]
        else {
            panic!("expected a text message");
        };
        assert!(text.contains("- fix the login"));
        assert!(text.contains("fix(auth): a"));
        assert!(!text.contains("Commits on the branch"));
        assert!(text.ends_with("Diff:\n+line"));
    }
}
