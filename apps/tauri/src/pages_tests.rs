//! Checks on the files of the app's own page. Its behaviour is tested in a
//! browser by `pages-test/run.mjs`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::{BTreeMap, BTreeSet};

const STYLES: &str = include_str!("../pages/servers.css");
const TEXTS: &str = include_str!("../pages/servers-text.js");
const TOKENS: &str = include_str!("../../../crates/web/ui/src/theme/tokens.css");

/// The custom properties of the first block after `selector`.
fn properties<'a>(css: &'a str, selector: &str) -> BTreeMap<&'a str, &'a str> {
    let after = css.split_once(selector).expect(selector).1;
    let block = after.split_once('{').unwrap().1.split_once('}').unwrap().0;
    block
        .split(';')
        .filter_map(|line| {
            line.rsplit_once("*/")
                .map_or(line, |(_, rest)| rest)
                .split_once(':')
        })
        .map(|(name, value)| (name.trim(), value.trim()))
        .filter(|(name, _)| name.starts_with("--"))
        .collect()
}

#[test]
fn the_colours_are_those_of_the_web_ui() {
    for (own, theirs) in [
        (":root", r#"[data-theme="light"]"#),
        (
            "@media (prefers-color-scheme: dark) {",
            r#"[data-theme="dark"]"#,
        ),
    ] {
        let tokens = properties(TOKENS, theirs);
        let used = properties(STYLES, own);
        let colours: Vec<_> = used
            .iter()
            .filter(|(_, value)| value.starts_with('#'))
            .collect();
        assert!(colours.len() > 10, "{own}");
        for (name, value) in colours {
            assert_eq!(tokens.get(name), Some(value), "{name} in {theirs}");
        }
    }
}

#[test]
fn every_language_has_every_text() {
    let json = TEXTS
        .trim()
        .strip_prefix("window.ANTRE_TEXT = ")
        .unwrap()
        .strip_suffix(';')
        .unwrap();
    let texts: BTreeMap<String, BTreeMap<String, String>> = serde_json::from_str(json).unwrap();
    assert_eq!(texts.keys().collect::<Vec<_>>(), [
        "en", "fr", "zh", "zh-TW"
    ]);
    let english = &texts["en"];
    for (language, own) in &texts {
        assert_eq!(
            own.keys().collect::<BTreeSet<_>>(),
            english.keys().collect::<BTreeSet<_>>(),
            "{language}"
        );
        for (key, text) in own {
            assert!(!text.trim().is_empty(), "{language}.{key}");
            assert_eq!(
                text.contains("{name}"),
                english[key].contains("{name}"),
                "{language}.{key}"
            );
        }
    }
}
