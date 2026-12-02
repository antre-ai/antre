#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

#[tokio::test]
async fn a_chapter_needs_a_title() {
    let result = MarkChapterTool
        .execute(json!({ "title": " Implementation ", "summary": "" }))
        .await
        .unwrap();
    assert_eq!(
        result,
        json!({ "title": "Implementation", "summary": null })
    );
    assert!(
        MarkChapterTool
            .execute(json!({ "title": "  " }))
            .await
            .is_err()
    );
    assert!(
        MarkChapterTool
            .execute(json!({ "title": "x".repeat(81) }))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn wrap_up_keeps_the_recap_question_and_buttons() {
    let result = WrapUpTool
        .execute(json!({
            "recap": "Tests pass. Nothing committed.",
            "ask": "Commit now?",
            "actions": [
                { "label": "Commit", "action": "commit" },
                { "label": "Not yet" }
            ]
        }))
        .await
        .unwrap();
    assert_eq!(result["recap"], "Tests pass. Nothing committed.");
    assert_eq!(result["ask"], "Commit now?");
    assert_eq!(
        result["actions"],
        json!([{ "label": "Commit", "action": "commit" }, { "label": "Not yet" }])
    );
}

#[tokio::test]
async fn wrap_up_with_a_recap_alone_has_no_question() {
    let result = WrapUpTool
        .execute(json!({ "recap": "Done." }))
        .await
        .unwrap();
    assert_eq!(
        result,
        json!({ "recap": "Done.", "ask": null, "actions": [] })
    );
}

#[tokio::test]
async fn wrap_up_refuses_bad_buttons() {
    for params in [
        json!({ "ask": "?" }),
        json!({ "recap": "r", "actions": [{ "label": "Yes" }] }),
        json!({ "recap": "r", "ask": "?", "actions": [{ "label": "a" }, { "label": "b" }, { "label": "c" }] }),
        json!({ "recap": "r", "ask": "?", "actions": [{ "label": "a very long button label indeed" }] }),
        json!({ "recap": "r", "ask": "?", "actions": [{ "label": "Go", "action": "merge" }] }),
    ] {
        assert!(
            WrapUpTool.execute(params.clone()).await.is_err(),
            "{params}"
        );
    }
}

#[tokio::test]
async fn a_proposal_needs_a_title_and_a_brief() {
    let result = ProposeSessionTool
        .execute(json!({ "title": "Fix docs", "brief": "Update docs/src/a.md." }))
        .await
        .unwrap();
    assert_eq!(result["title"], "Fix docs");
    assert_eq!(result["brief"], "Update docs/src/a.md.");
    assert!(
        ProposeSessionTool
            .execute(json!({ "title": "Fix docs" }))
            .await
            .is_err()
    );
}
