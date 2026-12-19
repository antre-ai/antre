//! Parts of a mod left out because a capability they need was refused.

use std::fmt;

use serde::Serialize;

/// Sent as its code, for a page that writes the sentence in its own language;
/// `Display` is the English one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "part", rename_all = "camelCase")]
pub enum SkippedPart {
    Tools,
    /// A hook that no longer receives some of its events, or any.
    HookEvents {
        hook: String,
    },
    Panels,
    StatusItems,
    Commands,
    Settings,
    Toasts,
}

impl fmt::Display for SkippedPart {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Tools => "tools need `tool`",
            Self::HookEvents { hook } => {
                return write!(formatter, "hook {hook} lost refused events");
            },
            Self::Panels => "panels need `ui:pane`",
            Self::StatusItems => "status items need `ui:status`",
            Self::Commands => "commands need `ui:palette`",
            Self::Settings => "settings need `ui:settings`",
            Self::Toasts => "toasts need `ui:notify`",
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, serde_json::json};

    #[test]
    fn a_part_has_a_sentence_and_a_code() {
        let part = SkippedPart::HookEvents {
            hook: "audit".into(),
        };
        assert_eq!(part.to_string(), "hook audit lost refused events");
        assert_eq!(
            serde_json::to_value(&part).unwrap(),
            json!({"part": "hookEvents", "hook": "audit"})
        );
        assert_eq!(SkippedPart::Tools.to_string(), "tools need `tool`");
        assert_eq!(
            serde_json::to_value(SkippedPart::StatusItems).unwrap(),
            json!({"part": "statusItems"})
        );
    }
}
