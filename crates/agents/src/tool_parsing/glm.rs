//! GLM (Z.ai) tool calls that escape the `<tool_call>` wrapper, or that leak
//! into the name of a native call, such as
//! `exec<arg_key>command</arg_key><arg_value>ls</arg_value>` written as text, or
//! a native call named `tool_search(query</arg_key><arg_value>x</arg_value>`.

use serde_json::{Map, Value};

use {
    super::{ParsedBlock, is_valid_tool_name, new_text_tool_call, parse_param_value},
    crate::model::ToolCall,
};

const KEY_OPEN: &str = "<arg_key>";
const KEY_CLOSE: &str = "</arg_key>";
const VALUE_OPEN: &str = "<arg_value>";
const VALUE_CLOSE: &str = "</arg_value>";
const CALL_OPEN: &str = "<tool_call>";
const CALL_CLOSE: &str = "</tool_call>";

/// Markers that never appear in a real tool name.
const LEAK_MARKERS: [&str; 6] = [KEY_OPEN, KEY_CLOSE, VALUE_OPEN, VALUE_CLOSE, CALL_OPEN, "("];

fn is_name_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

/// `<arg_key>k</arg_key><arg_value>v</arg_value>` pairs at the start of
/// `text`, separated by whitespace only. Returns the arguments and the byte
/// offset just past the last pair, or `None` without a complete pair.
fn contiguous_pairs(text: &str) -> Option<(Map<String, Value>, usize)> {
    let mut args = Map::new();
    let mut cursor = 0;
    let mut end = None;
    loop {
        let rest = &text[cursor..];
        let skipped = rest.len() - rest.trim_start().len();
        let Some(after_open) = rest[skipped..].strip_prefix(KEY_OPEN) else {
            break;
        };
        let key_start = cursor + skipped + KEY_OPEN.len();
        let Some(key_len) = after_open.find(KEY_CLOSE) else {
            break;
        };
        let key = after_open[..key_len].trim();
        let after_key = &after_open[key_len + KEY_CLOSE.len()..];
        let gap = after_key.len() - after_key.trim_start().len();
        let Some(after_value_open) = after_key[gap..].strip_prefix(VALUE_OPEN) else {
            break;
        };
        let Some(value_len) = after_value_open.find(VALUE_CLOSE) else {
            break;
        };
        let value_start = key_start + key_len + KEY_CLOSE.len() + gap + VALUE_OPEN.len();
        let value = &text[value_start..value_start + value_len];
        if !key.is_empty() {
            args.insert(key.to_string(), parse_param_value(value));
        }
        cursor = value_start + value_len + VALUE_CLOSE.len();
        end = Some(cursor);
    }
    let end = end?;
    (!args.is_empty()).then_some((args, end))
}

/// Calls written as `name<arg_key>…</arg_value>` without the `<tool_call>`
/// wrapper (or without its closing tag).
pub(super) fn collect_unwrapped_blocks(text: &str, blocks: &mut Vec<ParsedBlock>) {
    let mut cursor = 0;
    while let Some(rel) = text[cursor..].find(KEY_OPEN) {
        let key_at = cursor + rel;
        let name_start = text[..key_at]
            .char_indices()
            .rev()
            .take_while(|(_, c)| is_name_char(*c))
            .last()
            .map_or(key_at, |(index, _)| index);
        let name = &text[name_start..key_at];
        let stands_alone = text[..name_start]
            .chars()
            .next_back()
            .is_none_or(|c| c.is_whitespace() || c == '>');
        let parsed = (is_valid_tool_name(name) && stands_alone)
            .then(|| contiguous_pairs(&text[key_at..]))
            .flatten();
        let Some((args, len)) = parsed else {
            cursor = key_at + KEY_OPEN.len();
            continue;
        };
        let mut end = key_at + len;
        let tail = &text[end..];
        if let Some(after) = tail.trim_start().strip_prefix(CALL_CLOSE) {
            end = text.len() - after.len();
        }
        blocks.push(ParsedBlock {
            tool_call: new_text_tool_call(name, args),
            start: name_start,
            end,
        });
        cursor = end;
    }
}

/// `key="value", other=2` inside a leaked `name(...)`.
fn call_style_args(inner: &str) -> Map<String, Value> {
    let inner = inner.trim();
    let inner = inner.find(')').map_or(inner, |close| &inner[..close]);
    let mut parts = Vec::new();
    let (mut start, mut quote) = (0, None);
    for (index, c) in inner.char_indices() {
        match (c, quote) {
            ('"' | '\'', None) => quote = Some(c),
            (c, Some(open)) if c == open => quote = None,
            (',', None) => {
                parts.push(&inner[start..index]);
                start = index + 1;
            },
            _ => {},
        }
    }
    parts.push(&inner[start..]);
    let mut args = Map::new();
    for part in parts {
        let Some((key, value)) = part.split_once('=') else {
            continue;
        };
        let key = key.trim();
        if !is_valid_tool_name(key) {
            continue;
        }
        let value = value.trim();
        let unquoted = ['"', '\'']
            .iter()
            .find_map(|quote| value.strip_prefix(*quote)?.strip_suffix(*quote));
        let value = match unquoted {
            Some(text) => Value::String(text.to_string()),
            None => parse_param_value(value),
        };
        args.insert(key.to_string(), value);
    }
    args
}

/// Rebuild a native call whose name carries GLM argument markup: the name
/// becomes the leading identifier and the leaked arguments fill the keys the
/// call does not already have. Returns whether the call was changed.
pub fn repair_leaked_tool_call(call: &mut ToolCall) -> bool {
    if !LEAK_MARKERS.iter().any(|marker| call.name.contains(marker)) {
        return false;
    }
    let raw = call.name.trim();
    let raw = raw.strip_prefix(CALL_OPEN).unwrap_or(raw).trim_start();
    let name_len = raw.find(|c: char| !is_name_char(c)).unwrap_or(raw.len());
    let name = &raw[..name_len];
    if !is_valid_tool_name(name) {
        return false;
    }
    let rest = &raw[name_len..];
    let leaked = match rest.strip_prefix('(') {
        Some(inner) if inner.contains(KEY_CLOSE) => {
            contiguous_pairs(&format!("{KEY_OPEN}{inner}")).map_or_else(Map::new, |(args, _)| args)
        },
        Some(inner) => call_style_args(inner),
        None => contiguous_pairs(rest).map_or_else(Map::new, |(args, _)| args),
    };
    let name = name.to_string();
    match call.arguments.as_object_mut() {
        Some(existing) => {
            for (key, value) in leaked {
                existing.entry(key).or_insert(value);
            }
        },
        None => call.arguments = Value::Object(leaked),
    }
    call.name = name;
    true
}

/// [`repair_leaked_tool_call`] on every call; returns how many changed.
pub fn repair_leaked_tool_calls(calls: &mut [ToolCall]) -> usize {
    calls
        .iter_mut()
        .map(repair_leaked_tool_call)
        .filter(|changed| *changed)
        .count()
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use serde_json::json;

    use {super::*, crate::tool_parsing::parse_tool_calls_from_text};

    fn native(name: &str, arguments: Value) -> ToolCall {
        ToolCall {
            id: "call_1".into(),
            name: name.into(),
            arguments,
            argument_diagnostic: None,
            metadata: None,
        }
    }

    #[test]
    fn a_call_without_its_wrapper_is_parsed() {
        let text = "Je lance la commande.\nexec<arg_key>command</arg_key><arg_value>echo ok</arg_value>\n<arg_key>timeout</arg_key><arg_value>30</arg_value>";
        let (calls, remaining) = parse_tool_calls_from_text(text);
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].name, "exec");
        assert_eq!(
            calls[0].arguments,
            json!({"command": "echo ok", "timeout": 30})
        );
        assert_eq!(remaining.as_deref(), Some("Je lance la commande."));
    }

    #[test]
    fn a_call_missing_only_its_closing_tag_is_parsed() {
        let text = "<tool_call>exec<arg_key>command</arg_key><arg_value>pwd</arg_value>";
        let (calls, remaining) = parse_tool_calls_from_text(text);
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].arguments, json!({"command": "pwd"}));
        assert!(remaining.is_none());
    }

    #[test]
    fn several_unwrapped_calls_are_all_parsed() {
        let text = "exec<arg_key>command</arg_key><arg_value>ls</arg_value>\nread_file<arg_key>path</arg_key><arg_value>/tmp/a</arg_value></tool_call>";
        let (calls, remaining) = parse_tool_calls_from_text(text);
        let names: Vec<_> = calls.iter().map(|call| call.name.as_str()).collect();
        assert_eq!(names, ["exec", "read_file"]);
        assert!(remaining.is_none());
    }

    #[test]
    fn json_values_are_decoded_and_others_kept_as_text() {
        let text = r#"spawn_agent<arg_key>allow_tools</arg_key><arg_value>["exec"]</arg_value><arg_key>task</arg_key><arg_value>look at it</arg_value>"#;
        let (calls, _) = parse_tool_calls_from_text(text);
        assert_eq!(
            calls[0].arguments,
            json!({"allow_tools": ["exec"], "task": "look at it"})
        );
    }

    #[test]
    fn a_wrapped_call_is_parsed_once() {
        let text = "<tool_call>exec<arg_key>command</arg_key><arg_value>ls</arg_value></tool_call>";
        let (calls, remaining) = parse_tool_calls_from_text(text);
        assert_eq!(calls.len(), 1);
        assert!(remaining.is_none());
    }

    #[test]
    fn a_call_streamed_in_pieces_is_parsed_once_assembled() {
        let chunks = [
            "ex",
            "ec<arg_",
            "key>command</arg_key><arg_val",
            "ue>ls -la</arg_value>",
        ];
        let assembled: String = chunks.concat();
        let (calls, _) = parse_tool_calls_from_text(&assembled);
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].arguments, json!({"command": "ls -la"}));
    }

    #[test]
    fn malformed_markup_stays_text() {
        for text in [
            "exec<arg_key>command</arg_key>ls",
            "exec<arg_key>command</arg_key><arg_value>ls",
            "talk about <arg_key> tags",
            "see foo.exec<arg_key>command</arg_key><arg_value>ls</arg_value>",
        ] {
            let (calls, remaining) = parse_tool_calls_from_text(text);
            assert!(calls.is_empty(), "{text}");
            assert_eq!(remaining.as_deref(), Some(text));
        }
    }

    #[test]
    fn markup_leaked_into_a_native_name_is_rebuilt() {
        let mut call = native(
            "tool_search(query</arg_key><arg_value>spawn subagent task status</arg_value>",
            json!({}),
        );
        assert!(repair_leaked_tool_call(&mut call));
        assert_eq!(call.name, "tool_search");
        assert_eq!(
            call.arguments,
            json!({"query": "spawn subagent task status"})
        );
    }

    #[test]
    fn a_call_style_leak_is_rebuilt() {
        let mut call = native(r#"tool_search(name="bash")</arg_value>"#, json!({}));
        assert!(repair_leaked_tool_call(&mut call));
        assert_eq!(call.name, "tool_search");
        assert_eq!(call.arguments, json!({"name": "bash"}));
    }

    #[test]
    fn leaked_pairs_after_the_name_fill_missing_arguments_only() {
        let mut call = native(
            "exec<arg_key>command</arg_key><arg_value>ls</arg_value><arg_key>timeout</arg_key><arg_value>5</arg_value>",
            json!({"command": "pwd"}),
        );
        assert!(repair_leaked_tool_call(&mut call));
        assert_eq!(call.name, "exec");
        assert_eq!(call.arguments, json!({"command": "pwd", "timeout": 5}));
    }

    #[test]
    fn clean_names_are_left_alone() {
        let mut calls = vec![
            native("exec", json!({"command": "ls"})),
            native("web-fetch", json!({})),
        ];
        assert_eq!(repair_leaked_tool_calls(&mut calls), 0);
        assert_eq!(calls[0].name, "exec");
        let mut junk = native("(nothing)", json!({}));
        assert!(!repair_leaked_tool_call(&mut junk));
        assert_eq!(junk.name, "(nothing)");
    }
}
