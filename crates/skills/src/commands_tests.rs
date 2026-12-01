#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

fn write(dir: &Path, relative: &str, content: &str) {
    let path = dir.join(relative);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, content).unwrap();
}

#[test]
fn frontmatter_fields_are_read_and_claude_tools_mapped() {
    let command = parse_command(
        "commit".into(),
        "---\ndescription: Create a git commit\nargument-hint: [message]\nmodel: claude-haiku-5-5\nallowed-tools: Bash(git add:*, git commit:*), Read, WebFetch, Read\n---\nCommit with $ARGUMENTS\n",
        CommandSource::Project,
    );
    assert_eq!(command.description, "Create a git commit");
    assert_eq!(command.argument_hint.as_deref(), Some("[message]"));
    assert_eq!(command.model.as_deref(), Some("claude-haiku-5-5"));
    assert_eq!(command.allowed_tools, vec!["exec", "Read", "web_fetch"]);
    assert_eq!(command.body, "Commit with $ARGUMENTS");
}

#[test]
fn a_command_without_frontmatter_is_described_by_its_first_line() {
    let command = parse_command(
        "review".into(),
        "\n# Review the diff\n\nLook for bugs.",
        CommandSource::Claude,
    );
    assert_eq!(command.description, "Review the diff");
    assert!(command.allowed_tools.is_empty());
    assert!(command.model.is_none());
    assert_eq!(command.body, "# Review the diff\n\nLook for bugs.");
}

#[test]
fn allowed_tools_may_be_a_yaml_list() {
    let command = parse_command(
        "x".into(),
        "---\nallowed-tools:\n  - Grep\n  - \"mcp__github__*\"\n---\nbody",
        CommandSource::Antre,
    );
    assert_eq!(command.allowed_tools, vec!["Grep", "mcp__github__*"]);
}

#[test]
fn arguments_fill_the_placeholders() {
    assert_eq!(
        expand("Fix issue $ARGUMENTS now", " #42 fast "),
        "Fix issue #42 fast now"
    );
    assert_eq!(
        expand("Review PR $1 with priority $2 ($3)", r#"456 "very high" "#),
        "Review PR 456 with priority very high ()"
    );
    assert_eq!(expand("Costs $5? $ARG", "x"), "Costs ? $ARG");
    assert_eq!(expand("Price in $", ""), "Price in $");
}

#[test]
fn arguments_without_a_placeholder_are_appended() {
    assert_eq!(
        expand("Summarize.", "the README"),
        "Summarize.\n\nARGUMENTS: the README"
    );
    assert_eq!(expand("Summarize.", "  "), "Summarize.");
}

#[test]
fn arguments_are_substituted_once() {
    assert_eq!(expand("$ARGUMENTS and $1", "$1"), "$1 and $1");
}

#[test]
fn discovery_namespaces_subdirectories_and_first_directory_wins() {
    let project = tempfile::tempdir().unwrap();
    let user = tempfile::tempdir().unwrap();
    write(project.path(), "review.md", "Project review");
    write(project.path(), "git/Commit.md", "Commit");
    write(project.path(), "notes.txt", "not a command");
    write(project.path(), "bad name.md", "spaces are not allowed");
    write(project.path(), "a/b/c/too-deep.md", "ignored");
    write(user.path(), "review.md", "User review");
    write(user.path(), "deploy.md", "Deploy");
    let dirs = vec![
        (project.path().to_path_buf(), CommandSource::Project),
        (user.path().join("missing"), CommandSource::Antre),
        (user.path().to_path_buf(), CommandSource::Claude),
    ];

    let commands = discover(&dirs);

    let names: Vec<_> = commands.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, vec!["deploy", "git:commit", "review"]);
    let review = commands.iter().find(|c| c.name == "review").unwrap();
    assert_eq!(review.source, CommandSource::Project);
    assert_eq!(review.description, "Project review");
    assert_eq!(find(&dirs, "deploy").unwrap().source, CommandSource::Claude);
    assert!(find(&dirs, "nope").is_none());
}

#[test]
fn oversized_files_are_skipped() {
    let dir = tempfile::tempdir().unwrap();
    write(
        dir.path(),
        "huge.md",
        &"x".repeat(MAX_COMMAND_BYTES as usize + 1),
    );
    assert!(discover(&[(dir.path().to_path_buf(), CommandSource::Project)]).is_empty());
}

#[test]
fn project_dirs_come_first() {
    let root = Path::new("/work/app");
    let dirs = command_dirs(Some(root));
    assert_eq!(
        dirs[0],
        (root.join(".antre/commands"), CommandSource::Project)
    );
    assert_eq!(
        dirs[1],
        (root.join(".claude/commands"), CommandSource::Project)
    );
    assert!(
        dirs[2..]
            .iter()
            .all(|(_, source)| *source != CommandSource::Project)
    );
}

#[test]
fn frontmatter_that_is_not_valid_yaml_is_still_read() {
    let command = parse_command(
        "review-pr".into(),
        "---\nargument-hint: [pr-number] [priority]\ndescription: 'Review: a pull request'\n---\nReview $1",
        CommandSource::Project,
    );
    assert_eq!(
        command.argument_hint.as_deref(),
        Some("[pr-number] [priority]")
    );
    assert_eq!(command.description, "Review: a pull request");
}
