//! What must not leave in an export without provider keys: the names of the
//! variables that hold one, and the keys themselves.

use std::{collections::BTreeSet, path::Path};

use {antre_accounts::is_llm_provider_entry, serde_json::Value};

use crate::config_files::{KEYS_FILE, LOGINS_FILE, read_entries};

/// Shorter keys are only compared with whole variables: looked for inside
/// other settings, the likes of `none` would match everywhere.
const MIN_SEARCHED_KEY: usize = 12;

/// Never printed: it holds the keys.
pub(crate) struct ProviderSecrets {
    names: BTreeSet<String>,
    values: BTreeSet<String>,
}

/// A variable of `[env]` or of the settings.
pub(crate) struct Variable {
    pub name: String,
    pub value: String,
}

impl ProviderSecrets {
    pub fn new(known: &[String]) -> anyhow::Result<Self> {
        if known.is_empty() {
            anyhow::bail!(
                "the variables that hold provider keys are not known, so they cannot be left out"
            );
        }
        Ok(Self {
            names: known.iter().cloned().collect(),
            values: BTreeSet::new(),
        })
    }

    /// The keys of an instance that has not moved them to its database yet.
    pub fn learn_files(&mut self, config_dir: &Path) -> anyhow::Result<()> {
        for (_, entry) in read_entries(&config_dir.join(KEYS_FILE))? {
            self.learn_json(&entry);
        }
        for (name, entry) in read_entries(&config_dir.join(LOGINS_FILE))? {
            if is_llm_provider_entry(&name) {
                self.learn_json(&entry);
            }
        }
        Ok(())
    }

    /// A credential as the database stores it: a key, or a login in JSON.
    pub fn learn_stored(&mut self, secret: &str) {
        match serde_json::from_str::<Value>(secret) {
            Ok(login @ Value::Object(_)) => self.learn_json(&login),
            _ => self.learn(secret),
        }
    }

    fn learn_json(&mut self, value: &Value) {
        match value {
            Value::Object(fields) => {
                for (name, field) in fields {
                    let name = name.to_ascii_lowercase();
                    match field {
                        Value::String(text)
                            if ["key", "token", "secret"]
                                .iter()
                                .any(|word| name.contains(word)) =>
                        {
                            self.learn(text);
                        },
                        _ => self.learn_json(field),
                    }
                }
            },
            Value::Array(values) => values.iter().for_each(|value| self.learn_json(value)),
            _ => {},
        }
    }

    /// The text of a credential: a key, `${NAME}`, or a mix of both.
    pub fn learn(&mut self, text: &str) {
        let text = text.trim();
        if text.is_empty() {
            return;
        }
        self.names
            .extend(references(text).into_iter().map(str::to_owned));
        if is_reference(text) {
            return;
        }
        self.values.insert(text.to_owned());
        // `Bearer <key>`
        if let Some((_, key)) = text.rsplit_once(char::is_whitespace) {
            self.values.insert(key.to_owned());
        }
    }

    pub fn learn_name(&mut self, name: String) {
        self.names.insert(name);
    }

    /// Follow variables that repeat a key or name another variable, until
    /// nothing new is found. Both the value of the process and the stored
    /// one count, as the first hides the second.
    pub fn settle(&mut self, variables: &[Variable]) {
        loop {
            let before = (self.names.len(), self.values.len());
            let from_process: Vec<String> = self
                .names
                .iter()
                .filter_map(|name| std::env::var(name).ok())
                .collect();
            for value in from_process {
                self.learn(&value);
            }
            for variable in variables {
                if self.covers(variable) {
                    self.names.insert(variable.name.clone());
                    self.learn(&variable.value);
                }
            }
            if before == (self.names.len(), self.values.len()) {
                return;
            }
        }
    }

    fn covers(&self, variable: &Variable) -> bool {
        self.is_name(&variable.name)
            || self.values.contains(variable.value.trim())
            || self.is_in(&variable.value)
    }

    pub fn is_name(&self, name: &str) -> bool {
        self.names.contains(name)
    }

    /// Whether a known key is written in `text`.
    pub fn is_in(&self, text: &str) -> bool {
        self.searched().any(|key| text.contains(key))
    }

    /// `text` with every known key blanked, for the places a structured
    /// edit does not reach, such as comments.
    pub fn blanked(&self, text: String) -> String {
        self.searched()
            .fold(text, |text, key| text.replace(key, "removed"))
    }

    fn searched(&self) -> impl Iterator<Item = &str> {
        self.values
            .iter()
            .map(String::as_str)
            .filter(|key| key.len() >= MIN_SEARCHED_KEY)
    }
}

/// Whether `text` is one `${NAME}` and nothing else, so holds no secret.
pub(crate) fn is_reference(text: &str) -> bool {
    text.trim()
        .strip_prefix("${")
        .and_then(|rest| rest.strip_suffix('}'))
        .is_some_and(is_variable_name)
}

fn is_variable_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

/// The names of every `${NAME}` in `text`.
pub(crate) fn references(text: &str) -> Vec<&str> {
    text.split("${")
        .skip(1)
        .filter_map(|rest| rest.split_once('}'))
        .map(|(name, _)| name)
        .filter(|name| is_variable_name(name))
        .collect()
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const KEY: &str = "sk-provider-secret-1234";

    fn variable(name: &str, value: &str) -> Variable {
        Variable {
            name: name.into(),
            value: value.into(),
        }
    }

    #[test]
    fn unknown_variables_stop_the_export() {
        assert!(ProviderSecrets::new(&[]).is_err());
    }

    #[test]
    fn variables_are_followed_by_name_and_by_value() {
        let mut secrets = ProviderSecrets::new(&["PORTABLE_KNOWN".into()]).unwrap();
        secrets.settle(&[
            variable("PORTABLE_COPY", KEY),
            variable("PORTABLE_REAL", KEY),
            variable("PORTABLE_KNOWN", "${PORTABLE_REAL}"),
            variable("portable_known", "another name"),
        ]);
        for name in ["PORTABLE_COPY", "PORTABLE_REAL", "PORTABLE_KNOWN"] {
            assert!(secrets.is_name(name), "{name}");
        }
        assert!(!secrets.is_name("portable_known"));
        assert!(secrets.is_in(&format!("https://host/?key={KEY}")));
        assert_eq!(secrets.blanked(format!("# {KEY}")), "# removed");
    }

    #[test]
    fn short_keys_only_match_a_whole_variable() {
        let mut secrets = ProviderSecrets::new(&["PORTABLE_KNOWN".into()]).unwrap();
        secrets.learn("none");
        secrets.settle(&[
            variable("PORTABLE_SAME", "none"),
            variable("PORTABLE_OTHER", "nonetheless"),
        ]);
        assert!(secrets.is_name("PORTABLE_SAME"));
        assert!(!secrets.is_name("PORTABLE_OTHER"));
        assert!(!secrets.is_in("none of them"));
    }

    #[test]
    fn logins_and_bearer_values_are_taken_apart() {
        let mut secrets = ProviderSecrets::new(&["PORTABLE_KNOWN".into()]).unwrap();
        secrets.learn_stored(r#"{"access_token":"login-access-token","expires_at":1}"#);
        secrets.learn("Bearer header-secret-token");
        assert!(secrets.is_in("login-access-token"));
        assert!(secrets.is_in("x header-secret-token"));
    }

    #[test]
    fn only_a_lone_reference_holds_no_secret() {
        assert!(is_reference(" ${MY_KEY} "));
        for text in ["${A}secret${B}", "Bearer ${A}", "$MY_KEY", "${}", "${A:-b}"] {
            assert!(!is_reference(text), "{text}");
        }
        assert_eq!(references("${A}secret${B_2} ${"), ["A", "B_2"]);
    }
}
