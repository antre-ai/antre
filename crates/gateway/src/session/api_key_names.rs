//! Names of the OpenAI-compatible API keys that created sessions, added to
//! session list entries so the web UI can group those sessions by key.

use std::collections::HashMap;

use {serde_json::Value, tracing::debug};

use crate::state::GatewayState;

const ID_FIELD: &str = "apiKeyId";
const NAME_FIELD: &str = "apiKeyName";

/// Add `apiKeyName` to every entry that has an `apiKeyId`. A key that no
/// longer exists gets a null name; the UI falls back to its id.
pub async fn annotate(state: &GatewayState, entries: &mut [Value]) {
    if !entries.iter().any(|entry| entry[ID_FIELD].is_i64()) {
        return;
    }
    let names = labels(state).await;
    apply(&names, entries);
}

async fn labels(state: &GatewayState) -> HashMap<i64, String> {
    let Some(store) = state.credential_store.as_ref() else {
        return HashMap::new();
    };
    store.api_key_labels().await.unwrap_or_else(|error| {
        debug!(%error, "could not read API key labels for the session list");
        HashMap::new()
    })
}

fn apply(names: &HashMap<i64, String>, entries: &mut [Value]) {
    for entry in entries {
        let Some(id) = entry[ID_FIELD].as_i64() else {
            continue;
        };
        if let Some(object) = entry.as_object_mut() {
            object.insert(
                NAME_FIELD.to_string(),
                names
                    .get(&id)
                    .map_or(Value::Null, |name| Value::from(name.clone())),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn names_entries_made_with_an_api_key() {
        let names = HashMap::from([(3, "CI bot".to_string())]);
        let mut entries = vec![
            json!({ "key": "openai:3:a", "apiKeyId": 3 }),
            json!({ "key": "openai:4:b", "apiKeyId": 4 }),
            json!({ "key": "main", "apiKeyId": null }),
        ];
        apply(&names, &mut entries);
        assert_eq!(entries[0][NAME_FIELD], "CI bot");
        assert!(entries[1][NAME_FIELD].is_null());
        assert!(entries[1].get(NAME_FIELD).is_some());
        assert!(entries[2].get(NAME_FIELD).is_none());
    }
}
