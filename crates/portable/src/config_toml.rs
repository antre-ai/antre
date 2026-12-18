//! The TOML files of an export without provider keys.

use std::path::Path;

use toml_edit::{Array, DocumentMut, Item, TableLike, Value};

use crate::{
    config_files::read_optional,
    provider_secrets::{ProviderSecrets, Variable, is_reference, references},
};

/// Settings of `[providers]` that hold the key of a provider.
const KEY_FIELDS: [&str; 2] = ["api_key", "setup_token"];
const URL_FIELDS: [&str; 2] = ["base_url", "url"];

/// A TOML file being cleaned.
pub(crate) struct ConfigToml {
    name: &'static str,
    document: DocumentMut,
    /// What was taken out, for the user: places, never values.
    pub removed: Vec<String>,
}

impl ConfigToml {
    /// `None` when there is no such file. One that cannot be read stops the
    /// export, as the keys in it cannot be found.
    pub fn read(directory: &Path, name: &'static str) -> anyhow::Result<Option<Self>> {
        let path = directory.join(name);
        let Some(text) = read_optional(&path)? else {
            return Ok(None);
        };
        let document = text.parse().map_err(|_| {
            anyhow::anyhow!(
                "{} is not valid TOML, so the keys it may hold cannot be left out",
                path.display()
            )
        })?;
        Ok(Some(Self {
            name,
            document,
            removed: Vec::new(),
        }))
    }

    /// Take out the credentials of `[providers]`. `${NAME}` references stay:
    /// they hold no secret.
    pub fn take_provider_keys(&mut self, secrets: &mut ProviderSecrets) {
        let Some(providers) = self
            .document
            .get_mut("providers")
            .and_then(Item::as_table_like_mut)
        else {
            return;
        };
        for (name, item) in providers.iter_mut() {
            let Some(provider) = item.as_table_like_mut() else {
                continue;
            };
            let place = format!("providers.{}", name.get());
            take_credentials(provider, &place, secrets, &mut self.removed);
            if let Some(accounts) = provider.get_mut("accounts") {
                for_each_table(accounts, &mut |account| {
                    let id = account.get("id").and_then(Item::as_str).unwrap_or("?");
                    let place = format!("{place}.accounts.{id}");
                    take_credentials(account, &place, secrets, &mut self.removed);
                });
            }
        }
    }

    /// The variables of `[env]`.
    pub fn variables(&self) -> Vec<Variable> {
        self.document
            .get("env")
            .and_then(Item::as_table_like)
            .into_iter()
            .flat_map(TableLike::iter)
            .filter_map(|(name, value)| {
                Some(Variable {
                    name: name.to_owned(),
                    value: value.as_str()?.to_owned(),
                })
            })
            .collect()
    }

    /// Take the variables that hold a provider key out of `[env]`, and
    /// return their names.
    pub fn take_variables(&mut self, secrets: &ProviderSecrets) -> Vec<String> {
        let Some(env) = self
            .document
            .get_mut("env")
            .and_then(Item::as_table_like_mut)
        else {
            return Vec::new();
        };
        let names: Vec<String> = env
            .iter()
            .map(|(name, _)| name.to_owned())
            .filter(|name| secrets.is_name(name))
            .collect();
        for name in &names {
            env.remove(name);
        }
        names
    }

    /// Take out the settings anywhere else that repeat a provider key, or
    /// give one to a program under the name of its variable.
    pub fn take_copies(&mut self, secrets: &ProviderSecrets) {
        clean_table(self.document.as_table_mut(), "", secrets, &mut self.removed);
    }

    /// Where `${name}` is used, besides the providers and `[env]`.
    pub fn uses(&self, name: &str) -> Vec<String> {
        let mut texts = Vec::new();
        for (key, item) in self.document.iter() {
            if key != "providers" && key != "env" {
                texts_of(item, key, &mut texts);
            }
        }
        texts
            .into_iter()
            .filter(|(_, text)| references(text).contains(&name))
            .map(|(place, _)| format!("{place} in {}", self.name))
            .collect()
    }

    pub fn into_text(self, secrets: &ProviderSecrets) -> String {
        secrets.blanked(self.document.to_string())
    }
}

fn take_credentials(
    table: &mut dyn TableLike,
    place: &str,
    secrets: &mut ProviderSecrets,
    removed: &mut Vec<String>,
) {
    for field in KEY_FIELDS {
        take_credential(table, field, place, secrets, removed);
    }
    if let Some(headers) = table.get_mut("headers").and_then(Item::as_table_like_mut) {
        let names: Vec<String> = headers.iter().map(|(name, _)| name.to_owned()).collect();
        let place = format!("{place}.headers");
        for name in names {
            // Which headers authenticate is up to each provider.
            take_credential(headers, &name, &place, secrets, removed);
        }
    }
    for field in URL_FIELDS {
        let cleaned = table
            .get(field)
            .and_then(Item::as_str)
            .and_then(|url| url_without_credentials(url, secrets));
        if let Some(url) = cleaned {
            table.insert(field, toml_edit::value(url));
            removed.push(format!("the credential in {place}.{field}"));
        }
    }
}

fn take_credential(
    table: &mut dyn TableLike,
    field: &str,
    place: &str,
    secrets: &mut ProviderSecrets,
    removed: &mut Vec<String>,
) {
    let Some(text) = table.get(field).and_then(Item::as_str) else {
        return;
    };
    secrets.learn(text);
    if text.trim().is_empty() || is_reference(text) {
        return;
    }
    table.remove(field);
    removed.push(format!("{place}.{field}"));
}

/// `url` without its user and password, and without the parameters that
/// carry a key. `None` when it has neither.
pub(crate) fn url_without_credentials(url: &str, secrets: &mut ProviderSecrets) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, path) = rest.split_at(end);
    let host = match authority.rsplit_once('@') {
        Some((user, host)) => {
            let password = user.split_once(':').map_or(user, |(_, password)| password);
            secrets.learn(password);
            host
        },
        None => authority,
    };
    let (path, fragment) = match path.split_once('#') {
        Some((path, fragment)) => (path, format!("#{fragment}")),
        None => (path, String::new()),
    };
    let path = match path.split_once('?') {
        Some((path, query)) => {
            let kept: Vec<&str> = query
                .split('&')
                .filter(|parameter| {
                    let (name, value) = parameter.split_once('=').unwrap_or((parameter, ""));
                    let carries_key = is_credential_name(name);
                    if carries_key {
                        secrets.learn(value);
                    }
                    !carries_key
                })
                .collect();
            if kept.is_empty() {
                path.to_owned()
            } else {
                format!("{path}?{}", kept.join("&"))
            }
        },
        None => path.to_owned(),
    };
    let cleaned = format!("{scheme}://{host}{path}{fragment}");
    (cleaned != url).then_some(cleaned)
}

fn is_credential_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["key", "token", "secret", "auth", "password", "sig"]
        .iter()
        .any(|word| name.contains(word))
}

fn for_each_table(item: &mut Item, each: &mut dyn FnMut(&mut dyn TableLike)) {
    match item {
        Item::ArrayOfTables(tables) => tables.iter_mut().for_each(|table| each(table)),
        Item::Value(Value::Array(array)) => array
            .iter_mut()
            .filter_map(Value::as_inline_table_mut)
            .for_each(|table| each(table)),
        _ => {},
    }
}

fn clean_table(
    table: &mut dyn TableLike,
    place: &str,
    secrets: &ProviderSecrets,
    removed: &mut Vec<String>,
) {
    let names: Vec<String> = table.iter().map(|(name, _)| name.to_owned()).collect();
    for name in names {
        let Some(item) = table.get_mut(&name) else {
            continue;
        };
        let place = if place.is_empty() {
            name.clone()
        } else {
            format!("{place}.{name}")
        };
        let is_copy = match item.as_str() {
            Some(text) => {
                let given =
                    secrets.is_name(&name) && !text.trim().is_empty() && !is_reference(text);
                given || secrets.is_in(text)
            },
            None => {
                clean_item(item, &place, secrets, removed);
                false
            },
        };
        if is_copy {
            table.remove(&name);
            removed.push(secrets.blanked(place));
        }
    }
}

fn clean_item(item: &mut Item, place: &str, secrets: &ProviderSecrets, removed: &mut Vec<String>) {
    if let Some(table) = item.as_table_like_mut() {
        clean_table(table, place, secrets, removed);
    } else if let Some(tables) = item.as_array_of_tables_mut() {
        for table in tables.iter_mut() {
            clean_table(table, place, secrets, removed);
        }
    } else if let Some(array) = item.as_array_mut() {
        clean_array(array, place, secrets, removed);
    }
}

fn clean_array(
    array: &mut Array,
    place: &str,
    secrets: &ProviderSecrets,
    removed: &mut Vec<String>,
) {
    for index in (0..array.len()).rev() {
        let is_copy = match array.get_mut(index) {
            Some(Value::String(text)) => secrets.is_in(text.value()),
            Some(Value::InlineTable(table)) => {
                clean_table(table, place, secrets, removed);
                false
            },
            Some(Value::Array(inner)) => {
                clean_array(inner, place, secrets, removed);
                false
            },
            _ => false,
        };
        if is_copy {
            array.remove(index);
            removed.push(place.to_owned());
        }
    }
}

fn texts_of(item: &Item, place: &str, texts: &mut Vec<(String, String)>) {
    match item {
        Item::Value(value) => texts_of_value(value, place, texts),
        Item::Table(table) => texts_of_table(table, place, texts),
        Item::ArrayOfTables(tables) => {
            for table in tables {
                texts_of_table(table, place, texts);
            }
        },
        Item::None => {},
    }
}

fn texts_of_table(table: &dyn TableLike, place: &str, texts: &mut Vec<(String, String)>) {
    for (name, item) in table.iter() {
        texts_of(item, &format!("{place}.{name}"), texts);
    }
}

fn texts_of_value(value: &Value, place: &str, texts: &mut Vec<(String, String)>) {
    match value {
        Value::String(text) => texts.push((place.to_owned(), text.value().clone())),
        Value::Array(array) => {
            for value in array {
                texts_of_value(value, place, texts);
            }
        },
        Value::InlineTable(table) => texts_of_table(table, place, texts),
        _ => {},
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn cleaned(text: &str) -> (String, Vec<String>, Vec<String>) {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(directory.path().join("antre.toml"), text).unwrap();
        let mut secrets = ProviderSecrets::new(&["PORTABLE_KNOWN".into()]).unwrap();
        let mut config = ConfigToml::read(directory.path(), "antre.toml")
            .unwrap()
            .unwrap();
        config.take_provider_keys(&mut secrets);
        secrets.settle(&config.variables());
        let variables = config.take_variables(&secrets);
        config.take_copies(&secrets);
        let mut removed = config.removed.clone();
        removed.sort();
        (config.into_text(&secrets), removed, variables)
    }

    #[test]
    fn keys_written_in_the_configuration_are_taken_out() {
        let (text, removed, variables) = cleaned(
            r#"
# kept, sk-inline-zai-0123456789 is not
[env]
PORTABLE_REAL = "sk-inline-variable-012345"
TZ = "Europe/Paris"

[providers.zai]
api_key = "sk-inline-zai-0123456789"
base_url = "https://me:inline-password-0123@host/v1?api-version=2&key=inline-url-key-0123#x"
headers = { Authorization = "Bearer inline-header-0123456789", X-Env = "${PORTABLE_HEADER}" }

[[providers.kimi-code.accounts]]
id = "work"
api_key = "${PORTABLE_A}inline${PORTABLE_B}"

[[providers.kimi-code.accounts]]
id = "personal"
api_key = "${PORTABLE_REAL}"

[providers.groq]
accounts = [{ id = "main", api_key = "gsk-inline-0123456789" }]

[voice.tts.openai]
api_key = "gsk-inline-0123456789"

[external_agents.agents.codex]
args = ["--key", "gsk-inline-0123456789"]
env = { PORTABLE_KNOWN = "inline-agent-key", OTHER = "stays" }
"#,
        );
        assert_eq!(removed, [
            "external_agents.agents.codex.args",
            "external_agents.agents.codex.env.PORTABLE_KNOWN",
            "providers.groq.accounts.main.api_key",
            "providers.kimi-code.accounts.work.api_key",
            "providers.zai.api_key",
            "providers.zai.headers.Authorization",
            "the credential in providers.zai.base_url",
            "voice.tts.openai.api_key",
        ]);
        assert_eq!(variables, ["PORTABLE_REAL"]);
        assert!(!text.contains("inline"), "{text}");
        for kept in [
            "# kept",
            "${PORTABLE_REAL}",
            "${PORTABLE_HEADER}",
            "https://host/v1?api-version=2#x",
            "Europe/Paris",
            "stays",
        ] {
            assert!(text.contains(kept), "{kept}");
        }
    }

    #[test]
    fn an_unreadable_file_stops_the_export_without_quoting_it() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(directory.path().join("antre.toml"), "api_key = sk-broken").unwrap();
        let error = ConfigToml::read(directory.path(), "antre.toml")
            .err()
            .unwrap();
        assert!(!error.to_string().contains("sk-broken"));
        assert!(
            ConfigToml::read(directory.path(), "none.toml")
                .unwrap()
                .is_none()
        );
    }
}
