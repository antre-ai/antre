//! The examples of the config template, once uncommented.

use {super::*, std::collections::HashSet};

/// The TOML of the template between two section titles: comment marks removed,
/// prose dropped, and the first of two examples of one key kept.
fn uncommented(from: &str, until: &str) -> String {
    let template = crate::template::default_config_template(18789);
    let section = template
        .split_once(&format!("\n# {from}\n"))
        .and_then(|(_, rest)| rest.split_once(&format!("\n# {until}\n")))
        .map(|(section, _)| section)
        .unwrap_or_else(|| panic!("no section {from} before {until}"));

    let mut toml = String::new();
    let mut seen = HashSet::new();
    let mut in_list = false;
    for line in section.lines() {
        let Some(line) = line.strip_prefix("# ") else {
            continue;
        };
        if in_list {
            in_list = line.trim() != "]";
        } else if line.starts_with('[') {
            let single = !line.starts_with("[[");
            if single && !seen.insert(line.to_string()) {
                panic!("{line} is shown twice");
            }
            seen.retain(|key| key.starts_with('['));
        } else {
            let Some((key, value)) = line.split_once(" = ") else {
                continue;
            };
            if key.contains(' ') || !seen.insert(key.to_string()) {
                continue;
            }
            in_list = value.trim() == "[";
        }
        toml.push_str(line);
        toml.push('\n');
    }
    toml
}

fn check(toml: &str) {
    let result = validate_toml_str(toml);
    let problems: Vec<_> = result
        .diagnostics
        .iter()
        .filter(|found| {
            found.severity == Severity::Error
                || found.category == "unknown-field"
                || found.category == "deprecated-field"
                || found.path.contains("accounts")
        })
        .collect();
    assert!(problems.is_empty(), "{problems:?}\n{toml}");
}

#[test]
fn provider_examples_are_valid_and_hold_accounts_only() {
    let toml = uncommented("LLM PROVIDERS", "MODEL OVERRIDES (GLOBAL)");
    assert!(toml.contains("[[providers.zai.accounts]]"), "{toml}");
    check(&toml);

    let config: AntreConfig = toml::from_str(&toml).unwrap();
    for (name, entry) in &config.providers.providers {
        assert!(entry.api_key.is_none(), "{name}");
        assert!(entry.setup_token.is_none(), "{name}");
    }
}

#[test]
fn auth_heartbeat_and_failover_examples_are_valid() {
    for (from, until) in [
        ("AUTHENTICATION", "OPENAI-COMPATIBLE API"),
        ("HEARTBEAT", "FAILOVER"),
        ("FAILOVER", "VOICE"),
    ] {
        check(&uncommented(from, until));
    }
    let failover: AntreConfig = toml::from_str(&uncommented("FAILOVER", "VOICE")).unwrap();
    let accounts: Vec<_> = failover
        .failover
        .fallback_models
        .iter()
        .map(|choice| choice.account.as_deref())
        .collect();
    assert_eq!(accounts, [None, Some("work")]);
}

#[test]
fn fallback_models_take_names_and_tables() {
    check(
        r#"
[failover]
fallback_models = ["zai::glm-5.3", { model = "zai::glm-5.3", account = "work" }, { model = "a" }]
"#,
    );
    let result =
        validate_toml_str("[failover]\nfallback_models = [{ model = \"a\", acount = \"work\" }]\n");
    assert!(
        result
            .diagnostics
            .iter()
            .any(|found| found.category == "unknown-field" && found.path.contains("acount")),
        "{:?}",
        result.diagnostics
    );
}
