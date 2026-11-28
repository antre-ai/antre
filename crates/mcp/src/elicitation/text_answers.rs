//! Answering an elicitation form from a chat channel, where there is no form
//! UI: pick an option, or type the values.

use serde_json::{Map, Number, Value};

use super::{ElicitationField, ElicitationFieldType, ElicitationSchema};

/// How a chat channel can collect the answer to a form.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ElicitationChoices {
    /// No fields: the user only accepts or declines.
    Confirm,
    /// One yes/no field.
    YesNo { field: String },
    /// One single-choice field: `(value, label)` per option.
    Pick {
        field: String,
        options: Vec<(String, String)>,
    },
    /// Anything else is typed: one value, or one `name: value` line per field.
    Text,
}

impl ElicitationChoices {
    /// Option labels, in order, for a channel to show as buttons.
    #[must_use]
    pub fn labels(&self) -> Vec<String> {
        match self {
            Self::Confirm => vec!["Accept".into()],
            Self::YesNo { .. } => vec!["Yes".into(), "No".into()],
            Self::Pick { options, .. } => options.iter().map(|(_, label)| label.clone()).collect(),
            Self::Text => Vec::new(),
        }
    }

    /// Accepted form content for option `index` of [`Self::labels`].
    #[must_use]
    pub fn answer(&self, index: usize) -> Option<Map<String, Value>> {
        let mut content = Map::new();
        match self {
            Self::Confirm => (index == 0).then_some(content),
            Self::YesNo { field } => {
                let value = match index {
                    0 => true,
                    1 => false,
                    _ => return None,
                };
                content.insert(field.clone(), Value::Bool(value));
                Some(content)
            },
            Self::Pick { field, options } => {
                let (value, _) = options.get(index)?;
                content.insert(field.clone(), Value::String(value.clone()));
                Some(content)
            },
            Self::Text => None,
        }
    }
}

impl ElicitationField {
    fn options(&self) -> Vec<(String, String)> {
        let named = self.enum_values.iter().enumerate().map(|(index, value)| {
            let label = self
                .enum_names
                .get(index)
                .cloned()
                .unwrap_or_else(|| value.clone());
            (value.clone(), label)
        });
        let titled = self.one_of.iter().map(|option| {
            let label = option.title.clone().unwrap_or_else(|| option.value.clone());
            (option.value.clone(), label)
        });
        named.chain(titled).collect()
    }

    fn parse_text(&self, name: &str, text: &str) -> Result<Value, String> {
        let text = text.trim();
        match self.kind {
            ElicitationFieldType::String => {
                let options = self.options();
                let picked = options.iter().find(|(value, label)| {
                    value.eq_ignore_ascii_case(text) || label.eq_ignore_ascii_case(text)
                });
                Ok(Value::String(picked.map_or_else(
                    || text.to_string(),
                    |(value, _)| value.clone(),
                )))
            },
            ElicitationFieldType::Integer => text
                .parse::<i64>()
                .map(Value::from)
                .map_err(|_| format!("'{name}' must be a whole number")),
            ElicitationFieldType::Number => text
                .parse::<f64>()
                .ok()
                .and_then(Number::from_f64)
                .map(Value::Number)
                .ok_or_else(|| format!("'{name}' must be a number")),
            ElicitationFieldType::Boolean => match text.to_lowercase().as_str() {
                "yes" | "y" | "true" | "on" | "1" => Ok(Value::Bool(true)),
                "no" | "n" | "false" | "off" | "0" => Ok(Value::Bool(false)),
                _ => Err(format!("'{name}' must be yes or no")),
            },
            ElicitationFieldType::Array => Ok(Value::Array(
                text.split(',')
                    .map(str::trim)
                    .filter(|item| !item.is_empty())
                    .map(|item| Value::String(item.to_string()))
                    .collect(),
            )),
        }
    }
}

impl ElicitationSchema {
    /// The simplest way a chat user can answer this form.
    #[must_use]
    pub fn choices(&self) -> ElicitationChoices {
        let mut fields = self.properties.iter();
        let Some((name, field)) = fields.next() else {
            return ElicitationChoices::Confirm;
        };
        if fields.next().is_some() {
            return ElicitationChoices::Text;
        }
        match field.kind {
            ElicitationFieldType::Boolean => ElicitationChoices::YesNo {
                field: name.clone(),
            },
            ElicitationFieldType::String if !field.options().is_empty() => {
                ElicitationChoices::Pick {
                    field: name.clone(),
                    options: field.options(),
                }
            },
            _ => ElicitationChoices::Text,
        }
    }

    /// What to type, for forms answered as text.
    #[must_use]
    pub fn text_hint(&self) -> String {
        if self.properties.len() == 1 {
            "or type your answer".into()
        } else {
            "or type one `name: value` line per field".into()
        }
    }

    /// Read a typed answer and check it against the schema.
    ///
    /// A one-field form takes the whole text as the value. Larger forms take
    /// one `name: value` (or `name = value`) line per field, where the name
    /// may also be the field title.
    pub fn answer_from_text(&self, text: &str) -> Result<Map<String, Value>, String> {
        let mut content = Map::new();
        if let [(name, field)] = self.properties.iter().collect::<Vec<_>>()[..] {
            content.insert(name.clone(), field.parse_text(name, text)?);
        } else {
            for line in text.lines().map(str::trim).filter(|line| !line.is_empty()) {
                let (key, value) = line
                    .split_once(':')
                    .or_else(|| line.split_once('='))
                    .ok_or_else(|| format!("expected `name: value`, got '{line}'"))?;
                let key = key.trim();
                let (name, field) = self
                    .properties
                    .iter()
                    .find(|(name, field)| {
                        name.eq_ignore_ascii_case(key)
                            || field
                                .title
                                .as_deref()
                                .is_some_and(|title| title.eq_ignore_ascii_case(key))
                    })
                    .ok_or_else(|| format!("unknown field '{key}'"))?;
                content.insert(name.clone(), field.parse_text(name, value)?);
            }
        }
        self.validate(&content)?;
        Ok(content)
    }
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use {super::*, serde_json::json};

    fn schema(value: Value) -> ElicitationSchema {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn empty_form_is_a_confirmation() {
        let form = schema(json!({"type": "object", "properties": {}}));
        let choices = form.choices();
        assert_eq!(choices, ElicitationChoices::Confirm);
        assert_eq!(choices.labels(), ["Accept"]);
        assert_eq!(choices.answer(0), Some(Map::new()));
        assert_eq!(choices.answer(1), None);
    }

    #[test]
    fn boolean_field_is_yes_no() {
        let form = schema(json!({"properties": {"ok": {"type": "boolean"}}}));
        let choices = form.choices();
        assert_eq!(choices.labels(), ["Yes", "No"]);
        assert_eq!(choices.answer(1).unwrap()["ok"], json!(false));
        assert_eq!(form.answer_from_text("yes").unwrap()["ok"], json!(true));
        assert!(form.answer_from_text("maybe").is_err());
    }

    #[test]
    fn enum_field_is_a_pick_with_titles() {
        let form = schema(json!({"properties": {
            "color": {"type": "string", "enum": ["r", "b"], "enumNames": ["Red", "Blue"]}
        }}));
        let choices = form.choices();
        assert_eq!(choices.labels(), ["Red", "Blue"]);
        assert_eq!(choices.answer(1).unwrap()["color"], json!("b"));
        assert_eq!(form.answer_from_text("red").unwrap()["color"], json!("r"));
        assert!(form.answer_from_text("green").is_err());
        let titled = schema(json!({"properties": {
            "size": {"type": "string", "oneOf": [{"const": "s", "title": "Small"}]}
        }}));
        assert_eq!(titled.choices().labels(), ["Small"]);
    }

    #[test]
    fn single_typed_field_takes_the_whole_reply() {
        let form = schema(json!({"properties": {"age": {"type": "integer", "maximum": 150}}}));
        assert_eq!(form.choices(), ElicitationChoices::Text);
        assert_eq!(form.text_hint(), "or type your answer");
        assert_eq!(form.answer_from_text(" 42 ").unwrap()["age"], json!(42));
        assert!(form.answer_from_text("forty").is_err());
        assert!(form.answer_from_text("400").is_err());
        let score = schema(json!({"properties": {"score": {"type": "number"}}}));
        assert_eq!(score.answer_from_text("0.5").unwrap()["score"], json!(0.5));
        let tags = schema(
            json!({"properties": {"tags": {"type": "array", "items": {"enum": ["a", "b"]}}}}),
        );
        assert_eq!(
            tags.answer_from_text("a, b").unwrap()["tags"],
            json!(["a", "b"])
        );
    }

    #[test]
    fn multi_field_form_reads_name_value_lines() {
        let form = schema(json!({
            "properties": {
                "name": {"type": "string", "title": "Full name"},
                "age": {"type": "integer"}
            },
            "required": ["name"]
        }));
        assert_eq!(form.choices(), ElicitationChoices::Text);
        assert!(form.text_hint().contains("name: value"));
        let answer = form
            .answer_from_text("Full name: Ada Lovelace\nage = 36")
            .unwrap();
        assert_eq!(answer["name"], json!("Ada Lovelace"));
        assert_eq!(answer["age"], json!(36));
        assert!(form.answer_from_text("age: 36").is_err());
        assert!(form.answer_from_text("Ada").is_err());
        assert!(form.answer_from_text("nick: x").is_err());
    }
}
