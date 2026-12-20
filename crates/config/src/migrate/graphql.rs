//! v2 → v3: the GraphQL API is gone, so `[graphql]` leaves `antre.toml`.
//!
//! toml_edit keeps the comments written above a table in that table's prefix,
//! and those above a key in the key's prefix: they would leave with the
//! section although they belong to what comes before it. They move to what
//! follows instead. The lines the template wrote about GraphQL go wherever
//! they are.

use toml_edit::{DocumentMut, Item, RawString, Table};

/// Lines the template wrote about GraphQL over its history, compared with
/// runs of spaces collapsed.
const TEMPLATE_LINES: &[&str] = &[
    "# [graphql]",
    "# enabled = false # Enable GraphQL endpoint (/graphql for HTTP + WebSocket)",
    "# Can be toggled at runtime in Settings > GraphQL",
    "# Can be turned on and off in Settings › GraphQL",
];

/// The title the template gave the section, between two rules of `═`.
const TEMPLATE_HEADING: &str = "# GRAPHQL";

pub(super) fn removed_graphql_section(doc: &mut DocumentMut) -> Vec<String> {
    let mut changes = Vec::new();
    if remove_section(doc) {
        changes.push("removed [graphql]: Antre no longer has a GraphQL API".to_string());
    }
    if drop_template_lines(doc) {
        changes.push("removed the template's comments about GraphQL".to_string());
    }
    changes
}

/// Removes `graphql` in any of its forms and moves the comments above it.
fn remove_section(doc: &mut DocumentMut) -> bool {
    let Some(index) = doc
        .as_table()
        .iter()
        .position(|(name, _)| name == "graphql")
    else {
        return false;
    };
    let Some((key, item)) = doc.as_table_mut().remove_entry("graphql") else {
        return false;
    };

    let mut above_key = prefix_text(key.leaf_decor().prefix());
    let mut headers = Vec::new();
    match &item {
        Item::Table(table) => {
            if table.is_dotted() {
                above_key.push_str(&dotted_comments(table));
            }
            collect_headers(table, &mut headers);
        },
        Item::ArrayOfTables(array) => {
            for table in array.iter() {
                collect_headers(table, &mut headers);
            }
        },
        Item::Value(_) | Item::None => {},
    }

    // Moved last to first, so that two pieces bound for the same place keep
    // their order.
    headers.sort_by_key(|(position, _)| std::cmp::Reverse(*position));
    for (position, comments) in headers {
        let next = next_table_position(doc.as_table(), position);
        prepend_to_table_or_end(doc, next, &comments);
    }
    let above_key = without_indentation(&above_key);
    if !above_key.trim().is_empty() {
        prepend_after_root_key(doc, index, above_key);
    }
    true
}

/// The comments without the indentation of the removed line, which the
/// parser leaves after their last line break.
fn without_indentation(text: &str) -> &str {
    text.rfind('\n').map_or("", |end| &text[..=end])
}

/// The header comments of a removed table and of the tables under it, with
/// the position of their header.
fn collect_headers(table: &Table, headers: &mut Vec<(isize, String)>) {
    if let Some(position) = table.position().filter(|_| has_header(table)) {
        let prefix = prefix_text(table.decor().prefix());
        let comments = without_indentation(&prefix);
        if !comments.trim().is_empty() {
            headers.push((position, comments.to_string()));
        }
    }
    for child in child_tables(table) {
        collect_headers(child, headers);
    }
}

/// `graphql.enabled = true` at the root: the comments are on its keys.
fn dotted_comments(table: &Table) -> String {
    let mut comments = String::new();
    for (name, item) in table.iter() {
        if let Some(key) = table.key(name) {
            comments.push_str(&prefix_text(key.leaf_decor().prefix()));
        }
        if let Some(child) = item.as_table().filter(|child| child.is_dotted()) {
            comments.push_str(&dotted_comments(child));
        }
    }
    comments
}

/// Comments that stood above a root key go above the next root line, or else
/// above the first table, or else at the end of the file.
fn prepend_after_root_key(doc: &mut DocumentMut, index: usize, comments: &str) {
    let next_line = doc
        .as_table()
        .iter()
        .skip(index)
        .find(|(_, item)| item.is_value() || item.as_table().is_some_and(Table::is_dotted))
        .map(|(name, _)| name.to_string());
    if let Some(name) = next_line
        && prepend_to_line(doc.as_table_mut(), &name, comments)
    {
        return;
    }
    let first_table = next_table_position(doc.as_table(), isize::MIN);
    prepend_to_table_or_end(doc, first_table, comments);
}

/// Puts the comments above the line of `name`. For a dotted table, that is
/// its first key, whose own key carries the prefix of the line.
fn prepend_to_line(table: &mut Table, name: &str, comments: &str) -> bool {
    let Some((mut key, item)) = table.get_key_value_mut(name) else {
        return false;
    };
    match item {
        Item::Value(_) => {
            let own = prefix_text(key.leaf_decor().prefix());
            key.leaf_decor_mut().set_prefix(join(comments, &own));
            true
        },
        Item::Table(dotted) if dotted.is_dotted() => {
            let first = dotted
                .iter()
                .find(|(_, item)| item.is_value() || item.as_table().is_some_and(Table::is_dotted))
                .map(|(name, _)| name.to_string());
            first.is_some_and(|first| prepend_to_line(dotted, &first, comments))
        },
        Item::Table(_) | Item::ArrayOfTables(_) | Item::None => false,
    }
}

fn prepend_to_table_or_end(doc: &mut DocumentMut, position: Option<isize>, comments: &str) {
    if let Some(table) = position.and_then(|position| table_at(doc.as_table_mut(), position)) {
        let own = prefix_text(table.decor().prefix());
        table.decor_mut().set_prefix(join(comments, &own));
        return;
    }
    let trailing = doc.trailing().as_str().unwrap_or_default().to_string();
    doc.set_trailing(join(comments, &trailing));
}

/// Removes the template's lines about GraphQL from every table prefix and
/// from the end of the file. Returns whether any went.
fn drop_template_lines(doc: &mut DocumentMut) -> bool {
    let mut dropped = drop_in_tables(doc.as_table_mut());
    let trailing = doc.trailing().as_str().unwrap_or_default().to_string();
    if let Some(kept) = without_template_lines(&trailing) {
        doc.set_trailing(kept);
        dropped = true;
    }
    dropped
}

fn drop_in_tables(table: &mut Table) -> bool {
    let mut dropped = false;
    for (_, item) in table.iter_mut() {
        let children: Vec<&mut Table> = match item {
            Item::Table(child) => vec![child],
            Item::ArrayOfTables(array) => array.iter_mut().collect(),
            Item::Value(_) | Item::None => Vec::new(),
        };
        for child in children {
            let own = prefix_text(child.decor().prefix());
            if let Some(kept) = without_template_lines(&own) {
                child.decor_mut().set_prefix(kept);
                dropped = true;
            }
            dropped |= drop_in_tables(child);
        }
    }
    dropped
}

/// The text without the template's GraphQL heading and lines, or `None` when
/// it has none. Blank lines left side by side by a removal become one.
fn without_template_lines(text: &str) -> Option<String> {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let mut kept: Vec<&str> = Vec::with_capacity(lines.len());
    let mut removed_any = false;
    let mut in_gap = false;
    let mut index = 0;
    while index < lines.len() {
        let heading = index + 2 < lines.len()
            && is_rule(lines[index])
            && lines[index + 1].trim() == TEMPLATE_HEADING
            && is_rule(lines[index + 2]);
        let skipped = if heading {
            3
        } else if TEMPLATE_LINES.contains(&collapsed(lines[index]).as_str()) {
            1
        } else {
            0
        };
        if skipped > 0 {
            index += skipped;
            removed_any = true;
            in_gap = true;
            continue;
        }
        let line = lines[index];
        index += 1;
        if is_blank_line(line) {
            let after_blank = kept.last().is_none_or(|last| is_blank_line(last));
            if in_gap && after_blank {
                continue;
            }
        } else {
            in_gap = false;
        }
        kept.push(line);
    }
    removed_any.then(|| kept.concat())
}

/// `above` then `below`, with a blank line where they meet at most once.
fn join(above: &str, below: &str) -> String {
    let above_ends_blank = above
        .split_inclusive('\n')
        .next_back()
        .is_some_and(is_blank_line);
    if !above_ends_blank {
        return format!("{above}{below}");
    }
    let lines: Vec<&str> = below.split_inclusive('\n').collect();
    let first_kept = lines
        .iter()
        .position(|line| !is_blank_line(line))
        .unwrap_or(lines.len());
    format!("{above}{}", lines[first_kept..].concat())
}

fn is_blank_line(line: &str) -> bool {
    line.ends_with('\n') && line.trim().is_empty()
}

fn is_rule(line: &str) -> bool {
    let text = line.trim().trim_start_matches('#').trim();
    !text.is_empty() && text.chars().all(|character| character == '═')
}

fn collapsed(line: &str) -> String {
    line.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn prefix_text(prefix: Option<&RawString>) -> String {
    prefix
        .and_then(|prefix| prefix.as_str())
        .unwrap_or_default()
        .to_string()
}

/// The tables right under this one, `[[array]]` entries included.
fn child_tables(table: &Table) -> impl Iterator<Item = &Table> {
    table.iter().flat_map(|(_, item)| {
        let array = item
            .as_array_of_tables()
            .into_iter()
            .flat_map(|array| array.iter());
        item.as_table().into_iter().chain(array)
    })
}

/// Position of the first table header, at any depth, written after `after`.
fn next_table_position(table: &Table, after: isize) -> Option<isize> {
    child_tables(table)
        .flat_map(|child| {
            let own = child
                .position()
                .filter(|position| *position > after && has_header(child));
            own.into_iter().chain(next_table_position(child, after))
        })
        .min()
}

/// Implicit and dotted tables print no header, so no prefix either.
fn has_header(table: &Table) -> bool {
    !table.is_implicit() && !table.is_dotted()
}

fn table_at(table: &mut Table, position: isize) -> Option<&mut Table> {
    for (_, item) in table.iter_mut() {
        let children: Vec<&mut Table> = match item {
            Item::Table(child) => vec![child],
            Item::ArrayOfTables(array) => array.iter_mut().collect(),
            Item::Value(_) | Item::None => Vec::new(),
        };
        for child in children {
            if child.position() == Some(position) && has_header(child) {
                return Some(child);
            }
            if let Some(found) = table_at(child, position) {
                return Some(found);
            }
        }
    }
    None
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::{super::migrate_document, *};

    fn migrated(text: &str) -> String {
        let mut doc: DocumentMut = text.parse().unwrap();
        migrate_document(&mut doc).unwrap().unwrap();
        doc.to_string()
    }

    const RULE: &str =
        "# ══════════════════════════════════════════════════════════════════════════════";

    /// A file made from the template of one era: what comes before its
    /// GraphQL block, the block, and what follows.
    struct Era {
        before: String,
        block: String,
        after: String,
    }

    impl Era {
        fn new(version: &str, auth: &str, graphql: &str) -> Self {
            Self {
                before: format!(
                    "{version}[server]\nport = 1234\n\n{RULE}\n# AUTHENTICATION\n{RULE}\n\n{auth}\n"
                ),
                block: format!("{RULE}\n# GRAPHQL\n{RULE}\n\n{graphql}\n"),
                after: format!("{RULE}\n# TLS / HTTPS\n{RULE}\n\n[tls]\nloopback_http = true\n"),
            }
        }

        fn file(&self) -> String {
            format!("{}{}{}", self.before, self.block, self.after)
        }

        fn without_block(&self) -> String {
            format!("{}{}", self.before, self.after)
        }
    }

    /// February to April 2026: both sections are real tables.
    fn february() -> Era {
        Era::new(
            "",
            "[auth]\ndisabled = false                  # true = disable auth entirely (DANGEROUS if exposed)\n",
            "[graphql]\nenabled = false                   # Enable GraphQL endpoint (/graphql for HTTP + WebSocket)\n                                  # Can be toggled at runtime in Settings > GraphQL\n",
        )
    }

    /// April to December 2026: both sections commented out.
    fn april() -> Era {
        Era::new(
            "",
            "# [auth]\n# disabled = false                  # true = disable auth entirely (DANGEROUS if exposed)\n",
            "# [graphql]\n# enabled = false                   # Enable GraphQL endpoint (/graphql for HTTP + WebSocket)\n                                    # Can be toggled at runtime in Settings > GraphQL\n",
        )
    }

    /// 19 December 2026: versioned, with the last wording.
    fn december() -> Era {
        Era::new(
            "config_version = 2                      # Schema version; Antre migrates older files on startup\n\n",
            "# [auth]\n# disabled = false                  # true = disable auth entirely (DANGEROUS if exposed)\n",
            "# [graphql]\n# enabled = false                   # Enable GraphQL endpoint (/graphql for HTTP + WebSocket)\n                                    # Can be turned on and off in Settings › GraphQL\n",
        )
    }

    #[test]
    fn the_graphql_block_of_every_template_era_goes_and_nothing_else() {
        for era in [february(), april()] {
            let text = migrated(&era.file());
            assert_eq!(text, format!("config_version = 3\n{}", era.without_block()));
            let config: crate::AntreConfig = toml::from_str(&text).unwrap();
            assert!(config.tls.loopback_http);
        }
        let era = december();
        assert_eq!(
            migrated(&era.file()),
            era.without_block()
                .replace("config_version = 2 ", "config_version = 3 ")
        );
    }

    #[test]
    fn an_enabled_section_goes_and_the_notes_above_it_stay() {
        let mut era = december();
        era.before = era.before.replace(
            "(DANGEROUS if exposed)\n",
            "(DANGEROUS if exposed)\n# My own note on auth\n",
        );
        era.block = era.block.replace(
            "# [graphql]\n# enabled = false ",
            "[graphql]\nenabled = true ",
        );
        assert_eq!(
            migrated(&era.file()),
            era.without_block()
                .replace("config_version = 2 ", "config_version = 3 ")
        );
    }

    #[test]
    fn a_dotted_section_hands_over_the_comments_of_its_tables_written_elsewhere() {
        let text = migrated(
            "config_version = 2\ngraphql.enabled = true\n\n[server]\nport = 1\n# my note about the proxy\n\n[graphql.y]\na = 1\n\n[tls]\nloopback_http = true\n",
        );
        assert_eq!(
            text,
            "config_version = 3\n\n[server]\nport = 1\n# my note about the proxy\n\n[tls]\nloopback_http = true\n"
        );
    }

    #[test]
    fn the_comments_above_a_root_section_stay_above_a_dotted_key_that_follows() {
        let text = migrated(
            "config_version = 2\n# note above\ngraphql.enabled = true\nserver.port = 1\n\n[tls]\nloopback_http = true\n",
        );
        assert_eq!(
            text,
            "config_version = 3\n# note above\nserver.port = 1\n\n[tls]\nloopback_http = true\n"
        );
    }

    #[test]
    fn an_indented_section_leaves_the_indentation_of_the_rest_alone() {
        let text = migrated(
            "config_version = 2\n[server]\n  port = 1\n  # note\n  [graphql]\n  enabled = true\n  [tls]\n  loopback_http = true\n",
        );
        assert_eq!(
            text,
            "config_version = 3\n[server]\n  port = 1\n  # note\n  [tls]\n  loopback_http = true\n"
        );
    }

    #[test]
    fn the_comments_of_a_last_section_keep_their_order_at_the_end() {
        let text = migrated(
            "config_version = 2\n\n[server]\nport = 1\n# A\n\n[graphql]\nenabled = false\n# B\n",
        );
        assert_eq!(
            text,
            "config_version = 3\n\n[server]\nport = 1\n# A\n\n# B\n"
        );
    }

    #[test]
    fn the_comments_reach_a_nested_table_that_comes_next() {
        let text = migrated(
            "config_version = 2\n\n# about the server\n[graphql]\nenabled = true\n\n[tools.exec]\ntimeout_secs = 5\n",
        );
        assert_eq!(
            text,
            "config_version = 3\n\n# about the server\n\n[tools.exec]\ntimeout_secs = 5\n"
        );
    }

    #[test]
    fn a_subtable_written_elsewhere_hands_its_comments_to_what_follows_it() {
        let text = migrated(
            "config_version = 2\n\n[graphql]\nenabled = true\n\n[server]\nport = 1\n# proxy = \"tor\"\n\n[graphql.extra]\nx = 1\n\n[tls]\nloopback_http = true\n",
        );
        assert_eq!(
            text,
            "config_version = 3\n\n[server]\nport = 1\n# proxy = \"tor\"\n\n[tls]\nloopback_http = true\n"
        );
    }

    #[test]
    fn an_inline_or_dotted_section_hands_its_comments_to_the_next_line() {
        for section in ["graphql = { enabled = true }", "graphql.enabled = true"] {
            let text = migrated(&format!(
                "config_version = 2\n# upstream_proxy = \"socks5h://127.0.0.1:9050\"\n{section}\nkept = 1\n\n[server]\nport = 1\n"
            ));
            assert_eq!(
                text,
                "config_version = 3\n# upstream_proxy = \"socks5h://127.0.0.1:9050\"\nkept = 1\n\n[server]\nport = 1\n",
                "{section}"
            );
        }
        let text = migrated(
            "config_version = 2\n# upstream_proxy = \"tor\"\ngraphql = { enabled = true }\n\n# servers\n[server]\nport = 1\n",
        );
        assert_eq!(
            text,
            "config_version = 3\n# upstream_proxy = \"tor\"\n\n# servers\n[server]\nport = 1\n"
        );
    }

    #[test]
    fn a_file_without_graphql_keeps_every_byte_but_the_version() {
        let template = crate::template::default_config_template(18789);
        let old = template.replace("config_version = 3 ", "config_version = 2 ");
        assert_ne!(old, template);
        let mut doc: DocumentMut = old.parse().unwrap();
        let report = migrate_document(&mut doc).unwrap().unwrap();
        assert!(report.changes.is_empty(), "{:?}", report.changes);
        assert_eq!(doc.to_string(), template);
    }

    #[test]
    fn other_comments_and_blank_lines_are_left_as_they_are() {
        let text = "config_version = 2\n\n\n\n# spaced out\n[server]\nport = 1\n\n\n# end\n";
        assert_eq!(
            migrated(text),
            text.replace("config_version = 2", "config_version = 3")
        );
    }
}
