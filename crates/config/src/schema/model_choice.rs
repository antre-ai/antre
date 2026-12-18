//! A model and, when the provider has several, the account that answers.

use serde::{Deserialize, Serialize};

/// Written as a bare model id, or as `{ model = "...", account = "..." }`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(from = "ModelChoiceRepr", into = "ModelChoiceRepr")]
pub struct ModelChoice {
    pub model: String,
    /// Account id or slug; `None` is Automatic.
    pub account: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(untagged)]
enum ModelChoiceRepr {
    Model(String),
    WithAccount {
        model: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account: Option<String>,
    },
}

impl From<ModelChoiceRepr> for ModelChoice {
    fn from(repr: ModelChoiceRepr) -> Self {
        match repr {
            ModelChoiceRepr::Model(model) => Self::from(model),
            ModelChoiceRepr::WithAccount { model, account } => Self { model, account },
        }
    }
}

impl From<ModelChoice> for ModelChoiceRepr {
    fn from(choice: ModelChoice) -> Self {
        match choice.account {
            None => Self::Model(choice.model),
            account => Self::WithAccount {
                model: choice.model,
                account,
            },
        }
    }
}

impl From<String> for ModelChoice {
    fn from(model: String) -> Self {
        Self {
            model,
            account: None,
        }
    }
}

impl From<&str> for ModelChoice {
    fn from(model: &str) -> Self {
        Self::from(model.to_string())
    }
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Debug, Serialize, Deserialize)]
    struct Holder {
        models: Vec<ModelChoice>,
    }

    #[test]
    fn both_forms_round_trip() {
        let text = r#"models = ["zai::glm-5.3", { model = "kimi-code::k3", account = "work" }]"#;
        let holder: Holder = toml::from_str(text).unwrap();
        assert_eq!(holder.models[0], ModelChoice::from("zai::glm-5.3"));
        assert_eq!(holder.models[1].model, "kimi-code::k3");
        assert_eq!(holder.models[1].account.as_deref(), Some("work"));
        let again: Holder = toml::from_str(&toml::to_string(&holder).unwrap()).unwrap();
        assert_eq!(again.models, holder.models);
        assert_eq!(
            serde_json::to_value(&holder.models).unwrap()[0],
            serde_json::json!("zai::glm-5.3")
        );
    }
}
