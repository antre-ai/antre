//! Keep `${VAR}` placeholders when a loaded config is written back.
//!
//! Configs are loaded with placeholders already resolved, so serializing one
//! would put the resolved values (often secrets from an environment file) on
//! disk in their place.

use std::collections::HashMap;

use toml_edit::{Item, Table, Value};

use crate::env_subst::{contains_env_placeholder, substitute_env_with_overrides};

/// Put back, in `updated`, the placeholder strings of `current` whose resolved
/// value is what `updated` holds. A value the user actually changed differs
/// from the resolution and is kept.
pub(super) fn restore_env_placeholders(updated: &mut Table, current: &Table) {
    let env = env_section(current);
    restore_table(updated, current, &env);
}

/// The `[env]` section, which placeholders elsewhere may reference.
fn env_section(current: &Table) -> HashMap<String, String> {
    current
        .get("env")
        .and_then(Item::as_table_like)
        .map(|table| {
            table
                .iter()
                .filter_map(|(key, item)| Some((key.to_string(), item.as_str()?.to_string())))
                .collect()
        })
        .unwrap_or_default()
}

fn restore_table(updated: &mut Table, current: &Table, env: &HashMap<String, String>) {
    for (key, item) in updated.iter_mut() {
        if let Some(current_item) = current.get(key.get()) {
            restore_item(item, current_item, env);
        }
    }
}

fn restore_item(updated: &mut Item, current: &Item, env: &HashMap<String, String>) {
    match (updated, current) {
        (Item::Table(updated), Item::Table(current)) => restore_table(updated, current, env),
        (Item::ArrayOfTables(updated), Item::ArrayOfTables(current)) => {
            for (updated, current) in updated.iter_mut().zip(current.iter()) {
                restore_table(updated, current, env);
            }
        },
        (Item::Value(updated), Item::Value(current)) => restore_value(updated, current, env),
        _ => {},
    }
}

fn restore_value(updated: &mut Value, current: &Value, env: &HashMap<String, String>) {
    match (updated, current) {
        (Value::String(resolved), Value::String(placeholder)) => {
            let placeholder = placeholder.value();
            if contains_env_placeholder(placeholder)
                && resolved.value() != placeholder
                && substitute_env_with_overrides(placeholder, env) == *resolved.value()
            {
                *resolved = toml_edit::Formatted::new(placeholder.clone());
            }
        },
        (Value::Array(updated), Value::Array(current)) => {
            for (updated, current) in updated.iter_mut().zip(current.iter()) {
                restore_value(updated, current, env);
            }
        },
        (Value::InlineTable(updated), Value::InlineTable(current)) => {
            for (key, value) in updated.iter_mut() {
                if let Some(current) = current.get(key.get()) {
                    restore_value(value, current, env);
                }
            }
        },
        _ => {},
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, toml_edit::DocumentMut};

    fn restored(updated: &str, current: &str) -> String {
        let mut updated: DocumentMut = updated.parse().unwrap();
        let current: DocumentMut = current.parse().unwrap();
        restore_env_placeholders(updated.as_table_mut(), current.as_table());
        updated.to_string()
    }

    #[test]
    fn resolved_values_go_back_to_their_placeholder() {
        let current = "[env]\nTOKEN = \"t-123\"\n\n[providers.openai]\napi_key = \"${TOKEN}\"\nurl = \"https://${TOKEN}.example\"\n";
        let updated = "[env]\nTOKEN = \"t-123\"\n\n[providers.openai]\napi_key = \"t-123\"\nurl = \"https://t-123.example\"\n";
        let out = restored(updated, current);
        assert!(out.contains("api_key = \"${TOKEN}\""), "{out}");
        assert!(out.contains("url = \"https://${TOKEN}.example\""), "{out}");
        assert!(!out.contains("api_key = \"t-123\""), "{out}");
    }

    #[test]
    fn a_value_the_user_changed_is_kept() {
        let current = "[env]\nTOKEN = \"t-123\"\n\n[identity]\nname = \"${TOKEN}\"\n";
        let updated = "[env]\nTOKEN = \"t-123\"\n\n[identity]\nname = \"Ada\"\n";
        assert!(restored(updated, current).contains("name = \"Ada\""));
    }

    #[test]
    fn placeholders_in_arrays_and_inline_tables_are_kept() {
        let current = "[env]\nA = \"one\"\n\n[x]\nlist = [\"${A}\", \"two\"]\ninline = { key = \"${A}\" }\n\n[[y]]\nv = \"${A}\"\n";
        let updated = "[env]\nA = \"one\"\n\n[x]\nlist = [\"one\", \"two\"]\ninline = { key = \"one\" }\n\n[[y]]\nv = \"one\"\n";
        let out = restored(updated, current);
        assert!(out.contains("list = [\"${A}\", \"two\"]"), "{out}");
        assert!(out.contains("key = \"${A}\""), "{out}");
        assert!(out.contains("v = \"${A}\""), "{out}");
    }

    #[test]
    fn values_without_placeholders_are_untouched() {
        let current = "[identity]\nname = \"Old\"\n";
        let updated = "[identity]\nname = \"New\"\n";
        assert!(restored(updated, current).contains("name = \"New\""));
    }
}
