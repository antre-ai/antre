//! `/model <name>`: find a model from a name or alias, for the web UI
//! (`models.resolve`) and the channel text command.
//!
//! An exact id (`provider::model` or the bare model id) or display name
//! wins. Otherwise every model whose id, name or provider contains all the
//! query's words matches, and the preferred, then recommended, then newest
//! one is picked. A few aliases name a family rather than a word in the id.

use serde_json::Value;

/// Aliases whose models carry none of the alias's letters in their id.
const ALIASES: &[(&str, &[&str])] = &[("fast", &["haiku", "flash", "mini", "nano", "lite"])];

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ModelMatch {
    /// The chosen entry of the model list.
    pub model: Option<Value>,
    /// Ids of the other models the query matched, best first.
    pub others: Vec<String>,
}

fn text(model: &Value, key: &str) -> String {
    model
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_lowercase()
}

fn bare_id(id: &str) -> &str {
    id.split_once("::").map_or(id, |(_, model)| model)
}

fn is_exact(model: &Value, wanted: &str) -> bool {
    let id = text(model, "id");
    id == wanted || bare_id(&id) == wanted || text(model, "displayName") == wanted
}

fn contains_all(model: &Value, words: &[&str]) -> bool {
    let haystack = format!(
        "{} {} {}",
        text(model, "id"),
        text(model, "displayName"),
        text(model, "provider")
    );
    words.iter().all(|word| haystack.contains(word))
}

fn matches(model: &Value, words: &[&str]) -> bool {
    if contains_all(model, words) {
        return true;
    }
    let [word] = words else {
        return false;
    };
    ALIASES
        .iter()
        .find(|(alias, _)| alias == word)
        .is_some_and(|(_, families)| families.iter().any(|family| contains_all(model, &[family])))
}

/// Sort key: preferred first, then recommended, then newest.
fn rank(model: &Value) -> (bool, bool, i64) {
    let flag = |key: &str| model.get(key).and_then(Value::as_bool).unwrap_or(false);
    let created = model.get("createdAt").and_then(Value::as_i64).unwrap_or(0);
    (!flag("preferred"), !flag("recommended"), -created)
}

#[must_use]
pub fn resolve(models: &[Value], query: &str) -> ModelMatch {
    let wanted = query.trim().to_lowercase();
    if wanted.is_empty() {
        return ModelMatch::default();
    }
    if let Some(exact) = models.iter().find(|model| is_exact(model, &wanted)) {
        return ModelMatch {
            model: Some(exact.clone()),
            others: Vec::new(),
        };
    }
    let words: Vec<&str> = wanted.split_whitespace().collect();
    let mut found: Vec<&Value> = models
        .iter()
        .filter(|model| matches(model, &words))
        .collect();
    found.sort_by_key(|model| rank(model));
    let mut found = found.into_iter();
    ModelMatch {
        model: found.next().cloned(),
        others: found
            .filter_map(|model| model.get("id").and_then(Value::as_str))
            .map(str::to_string)
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    fn models() -> Vec<Value> {
        vec![
            json!({"id": "anthropic::claude-opus-4-1", "displayName": "Claude Opus 4.1", "provider": "anthropic", "createdAt": 1}),
            json!({"id": "anthropic::claude-opus-4-5", "displayName": "Claude Opus 4.5", "provider": "anthropic", "createdAt": 2}),
            json!({"id": "anthropic::claude-sonnet-4-5", "displayName": "Claude Sonnet 4.5", "provider": "anthropic", "preferred": true}),
            json!({"id": "anthropic::claude-haiku-4-5", "displayName": "Claude Haiku 4.5", "provider": "anthropic"}),
            json!({"id": "openai::gpt-5", "displayName": "GPT-5", "provider": "openai", "recommended": true}),
            json!({"id": "openai::gpt-5-mini", "displayName": "GPT-5 mini", "provider": "openai"}),
        ]
    }

    fn picked(query: &str) -> Option<String> {
        resolve(&models(), query)
            .model
            .and_then(|model| model["id"].as_str().map(str::to_string))
    }

    #[test]
    fn exact_ids_and_names_win() {
        assert_eq!(picked("openai::gpt-5").as_deref(), Some("openai::gpt-5"));
        assert_eq!(picked("gpt-5").as_deref(), Some("openai::gpt-5"));
        assert_eq!(
            picked("Claude Haiku 4.5").as_deref(),
            Some("anthropic::claude-haiku-4-5")
        );
    }

    #[test]
    fn family_names_pick_the_preferred_then_newest() {
        assert_eq!(
            picked("opus").as_deref(),
            Some("anthropic::claude-opus-4-5")
        );
        assert_eq!(
            picked("sonnet").as_deref(),
            Some("anthropic::claude-sonnet-4-5")
        );
        assert_eq!(
            picked("haiku").as_deref(),
            Some("anthropic::claude-haiku-4-5")
        );
        assert_eq!(picked("openai mini").as_deref(), Some("openai::gpt-5-mini"));
        let opus = resolve(&models(), "OPUS");
        assert_eq!(opus.others, vec!["anthropic::claude-opus-4-1".to_string()]);
    }

    #[test]
    fn fast_names_small_models() {
        let fast = resolve(&models(), "fast");
        let mut all: Vec<String> = fast
            .model
            .into_iter()
            .filter_map(|model| model["id"].as_str().map(str::to_string))
            .chain(fast.others)
            .collect();
        all.sort();
        assert_eq!(all, vec![
            "anthropic::claude-haiku-4-5".to_string(),
            "openai::gpt-5-mini".to_string()
        ]);
    }

    #[test]
    fn unknown_or_empty_queries_match_nothing() {
        assert_eq!(resolve(&models(), "llama"), ModelMatch::default());
        assert_eq!(resolve(&models(), "   "), ModelMatch::default());
    }
}
