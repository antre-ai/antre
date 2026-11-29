//! Recent output of each session terminal tab, so a reconnecting pane can
//! repaint and the agent can read what the user ran (`terminal_read`).

use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    sync::{Arc, Mutex},
};

use {
    antre_agents::tool_registry::AgentTool,
    anyhow::Result,
    async_trait::async_trait,
    serde::Deserialize,
    serde_json::{Value, json},
};

/// Bytes kept per tab.
pub const TAB_LOG_BYTES: usize = 64 * 1024;
const DEFAULT_LINES: usize = 200;
const MAX_LINES: usize = 2_000;

#[derive(Debug, Default)]
struct TabLog {
    title: String,
    bytes: VecDeque<u8>,
}

#[derive(Debug, Default)]
pub struct TerminalLogs {
    sessions: Mutex<HashMap<String, BTreeMap<String, TabLog>>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TabTail {
    pub tab: String,
    pub title: String,
    pub text: String,
}

impl TerminalLogs {
    pub fn open(&self, session: &str, tab: &str, title: &str) {
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let log = sessions
            .entry(session.to_string())
            .or_default()
            .entry(tab.to_string())
            .or_default();
        log.title = title.to_string();
    }

    pub fn append(&self, session: &str, tab: &str, chunk: &[u8]) {
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let log = sessions
            .entry(session.to_string())
            .or_default()
            .entry(tab.to_string())
            .or_default();
        log.bytes.extend(chunk);
        let excess = log.bytes.len().saturating_sub(TAB_LOG_BYTES);
        log.bytes.drain(..excess);
    }

    pub fn close(&self, session: &str, tab: &str) {
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(tabs) = sessions.get_mut(session) {
            tabs.remove(tab);
            if tabs.is_empty() {
                sessions.remove(session);
            }
        }
    }

    /// Raw bytes of a tab, to repaint a pane that reconnects.
    #[must_use]
    pub fn raw(&self, session: &str, tab: &str) -> Vec<u8> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        sessions
            .get(session)
            .and_then(|tabs| tabs.get(tab))
            .map(|log| log.bytes.iter().copied().collect())
            .unwrap_or_default()
    }

    /// The last `lines` lines of every tab of a session (or of one tab),
    /// without escape sequences.
    #[must_use]
    pub fn tail(&self, session: &str, tab: Option<&str>, lines: usize) -> Vec<TabTail> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let Some(tabs) = sessions.get(session) else {
            return Vec::new();
        };
        tabs.iter()
            .filter(|(id, _)| tab.is_none_or(|wanted| wanted == id.as_str()))
            .map(|(id, log)| {
                let bytes: Vec<u8> = log.bytes.iter().copied().collect();
                let text = plain_text(&String::from_utf8_lossy(&bytes));
                TabTail {
                    tab: id.clone(),
                    title: log.title.clone(),
                    text: last_lines(&text, lines),
                }
            })
            .collect()
    }
}

/// Terminal output as a person reads it: escape sequences removed, carriage
/// returns overwriting the line, backspaces applied.
#[must_use]
pub fn plain_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut line = String::new();
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\u{1b}' => skip_escape(&mut chars),
            '\r' if chars.peek() == Some(&'\n') => {},
            '\r' => line.clear(),
            '\n' => {
                out.push_str(line.trim_end());
                out.push('\n');
                line.clear();
            },
            '\u{8}' => {
                line.pop();
            },
            '\t' => line.push('\t'),
            ch if ch.is_control() => {},
            ch => line.push(ch),
        }
    }
    out.push_str(line.trim_end());
    out
}

fn skip_escape(chars: &mut std::iter::Peekable<std::str::Chars<'_>>) {
    match chars.next() {
        // CSI: parameters, then one final byte in @..~.
        Some('[') => {
            for ch in chars.by_ref() {
                if ('@'..='~').contains(&ch) {
                    break;
                }
            }
        },
        // OSC, DCS, APC, PM: until BEL or ESC \.
        Some(']' | 'P' | '_' | '^') => {
            while let Some(ch) = chars.next() {
                if ch == '\u{7}' {
                    break;
                }
                if ch == '\u{1b}' && chars.peek() == Some(&'\\') {
                    chars.next();
                    break;
                }
            }
        },
        // Charset selection takes one more character.
        Some('(' | ')' | '*' | '+') => {
            chars.next();
        },
        _ => {},
    }
}

fn last_lines(text: &str, lines: usize) -> String {
    let trimmed = text.trim_end_matches('\n');
    let all: Vec<&str> = trimmed.lines().collect();
    let start = all.len().saturating_sub(lines);
    all[start..].join("\n")
}

/// Read-only access for the agent to the session's terminal tabs.
pub struct TerminalReadTool {
    logs: Arc<TerminalLogs>,
}

impl TerminalReadTool {
    #[must_use]
    pub fn new(logs: Arc<TerminalLogs>) -> Self {
        Self { logs }
    }
}

#[derive(Debug, Deserialize)]
struct TerminalReadParams {
    #[serde(rename = "_session_key")]
    session_key: Option<String>,
    #[serde(default)]
    lines: Option<usize>,
    #[serde(default)]
    tab: Option<String>,
}

#[async_trait]
impl AgentTool for TerminalReadTool {
    fn name(&self) -> &str {
        "terminal_read"
    }

    fn description(&self) -> &str {
        "Read the recent output of the terminal tabs the user opened next to this chat \
         (the Terminal pane). Use it when the user refers to something they ran or saw \
         there. Read-only: it cannot type into the terminal."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "lines": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_LINES,
                    "description": "Trailing lines per tab (default 200)."
                },
                "tab": {
                    "type": "string",
                    "description": "Only this tab id; every tab when omitted."
                }
            }
        })
    }

    async fn execute(&self, params: Value) -> Result<Value> {
        let params: TerminalReadParams = serde_json::from_value(params)?;
        let session = params
            .session_key
            .ok_or_else(|| anyhow::anyhow!("terminal_read needs a chat session"))?;
        let lines = params.lines.unwrap_or(DEFAULT_LINES).clamp(1, MAX_LINES);
        let tabs = self.logs.tail(&session, params.tab.as_deref(), lines);
        if tabs.is_empty() {
            return Ok(json!({
                "tabs": [],
                "note": "No terminal is open for this session.",
            }));
        }
        Ok(json!({
            "tabs": tabs
                .into_iter()
                .map(|tab| json!({ "tab": tab.tab, "title": tab.title, "output": tab.text }))
                .collect::<Vec<_>>(),
        }))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn escape_sequences_and_overwrites_are_removed() {
        let raw = "\u{1b}[1;32mok\u{1b}[0m done\r\n\u{1b}]0;title\u{7}prompt$ ls\r\n50%\r100%\nab\u{8}c\n";
        assert_eq!(plain_text(raw), "ok done\nprompt$ ls\n100%\nac\n");
    }

    #[test]
    fn logs_keep_only_the_newest_bytes() {
        let logs = TerminalLogs::default();
        logs.open("s", "t1", "zsh");
        logs.append("s", "t1", &vec![b'a'; TAB_LOG_BYTES]);
        logs.append("s", "t1", b"tail");
        let raw = logs.raw("s", "t1");
        assert_eq!(raw.len(), TAB_LOG_BYTES);
        assert!(raw.ends_with(b"tail"));
    }

    #[test]
    fn tails_are_per_session_and_tab() {
        let logs = TerminalLogs::default();
        logs.open("s", "t1", "zsh");
        logs.open("s", "t2", "server");
        logs.open("other", "t1", "zsh");
        logs.append("s", "t1", b"one\ntwo\nthree\n");
        logs.append("s", "t2", b"listening\n");
        logs.append("other", "t1", b"secret\n");

        let tails = logs.tail("s", None, 2);
        assert_eq!(tails.len(), 2);
        assert_eq!(tails[0].text, "two\nthree");
        assert_eq!(logs.tail("s", Some("t2"), 10)[0].title, "server");
        logs.close("s", "t1");
        logs.close("s", "t2");
        assert!(logs.tail("s", None, 10).is_empty());
        assert_eq!(logs.tail("other", None, 10)[0].text, "secret");
    }

    #[tokio::test]
    async fn the_tool_reads_only_its_own_session() {
        let logs = Arc::new(TerminalLogs::default());
        logs.open("s", "t1", "zsh");
        logs.append("s", "t1", b"cargo test\nok\n");
        logs.open("other", "t1", "zsh");
        logs.append("other", "t1", b"secret\n");
        let tool = TerminalReadTool::new(Arc::clone(&logs));

        let result = tool
            .execute(json!({ "_session_key": "s", "lines": 1 }))
            .await
            .unwrap();
        assert_eq!(result["tabs"][0]["output"], "ok");
        let empty = tool
            .execute(json!({ "_session_key": "nobody" }))
            .await
            .unwrap();
        assert_eq!(empty["tabs"], json!([]));
        assert!(tool.execute(json!({})).await.is_err());
    }
}
