//! Read and write one setting by its dotted path (`server.port`), for
//! `antre config get` and `antre config set`.

use toml_edit::{DocumentMut, Item, Table, Value};

use crate::{Error, Result};

/// The value at `key` in a config, rendered as TOML. Tables render as a
/// TOML document, scalars and arrays as a TOML value. An empty key renders
/// the whole config.
pub fn get(config: &crate::AntreConfig, key: &str) -> Result<String> {
    if key.is_empty() {
        return Ok(toml::to_string_pretty(config)?);
    }
    let mut current = toml::Value::try_from(config)?;
    for part in split(key)? {
        current = match current {
            toml::Value::Table(mut table) => table
                .remove(part)
                .ok_or_else(|| Error::message(format!("unknown setting: {key}")))?,
            _ => return Err(Error::message(format!("unknown setting: {key}"))),
        };
    }
    Ok(match current {
        toml::Value::Table(table) => toml::to_string_pretty(&table)?,
        toml::Value::String(text) => text,
        other => other.to_string(),
    })
}

/// Set `key` to `raw_value` in the TOML text of a config file, keeping
/// comments and layout. `raw_value` is read as a TOML value (`8080`, `true`,
/// `["a", "b"]`); anything that does not parse is stored as a string.
pub fn set(document: &str, key: &str, raw_value: &str) -> Result<String> {
    let mut doc: DocumentMut = document.parse()?;
    let parts = split(key)?;
    let (last, parents) = parts
        .split_last()
        .ok_or_else(|| Error::message("empty setting name"))?;
    let mut table: &mut Table = doc.as_table_mut();
    for part in parents {
        let entry = table.entry(part).or_insert_with(|| {
            let mut child = Table::new();
            child.set_implicit(true);
            Item::Table(child)
        });
        table = entry
            .as_table_mut()
            .ok_or_else(|| Error::message(format!("{part} in {key} is not a table")))?;
    }
    let parsed = raw_value
        .parse::<Value>()
        .unwrap_or_else(|_| Value::from(raw_value));
    let decor = table
        .get(last)
        .and_then(Item::as_value)
        .map(|existing| existing.decor().clone());
    let mut new_value = parsed;
    if let Some(decor) = decor {
        *new_value.decor_mut() = decor;
    }
    table.insert(last, Item::Value(new_value));
    Ok(doc.to_string())
}

fn split(key: &str) -> Result<Vec<&str>> {
    let parts: Vec<&str> = key.split('.').collect();
    if parts.iter().any(|part| part.trim().is_empty()) {
        return Err(Error::message(format!("invalid setting name: {key}")));
    }
    Ok(parts)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn get_reads_scalars_and_tables() {
        let mut config = crate::AntreConfig::default();
        config.server.port = 4242;
        assert_eq!(get(&config, "server.port").unwrap(), "4242");
        assert!(get(&config, "server").unwrap().contains("port = 4242"));
        assert!(get(&config, "server.nope").is_err());
        assert!(get(&config, "server..port").is_err());
    }

    #[test]
    fn set_keeps_comments_and_creates_tables() {
        let doc = "# top\n[server]\nport = 1 # the port\n";
        let updated = set(doc, "server.port", "8080").unwrap();
        assert!(updated.contains("# top"), "{updated}");
        assert!(updated.contains("port = 8080 # the port"), "{updated}");

        let updated = set(&updated, "chat.message_queue_mode", "collect").unwrap();
        let parsed: crate::AntreConfig = toml::from_str(&updated).unwrap();
        assert_eq!(parsed.server.port, 8080);
        assert!(
            updated.contains("message_queue_mode = \"collect\""),
            "{updated}"
        );

        let updated = set(&updated, "skills.disabled_bundled_skills", "[\"a\", \"b\"]").unwrap();
        let parsed: crate::AntreConfig = toml::from_str(&updated).unwrap();
        assert_eq!(parsed.skills.disabled_bundled_skills, vec!["a", "b"]);

        assert!(set("[server]\nport = 1\n", "server.port.x", "1").is_err());
    }
}
