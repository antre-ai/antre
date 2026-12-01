//! Sandbox backend descriptors shown in the settings UI.

use serde_json::{Value, json};

/// Entry for the OS sandbox detected on this host (`"seatbelt"`,
/// `"bubblewrap"`, `"wsl"` or `"appcontainer"`), or an install hint on Linux and Windows when
/// none is usable.
pub(crate) fn os_sandbox_backend_entry(detected: Option<&str>) -> Option<Value> {
    match detected {
        Some("seatbelt") => Some(json!({
            "id": "seatbelt",
            "label": "macOS Seatbelt (OS sandbox)",
            "kind": "local",
            "available": true,
            "description": "No container needed. System read-only, writes limited to the workspace and sandbox home, home directory and secrets hidden, network only through the egress proxy.",
        })),
        Some("bubblewrap") => Some(json!({
            "id": "bubblewrap",
            "label": "Linux bubblewrap (OS sandbox)",
            "kind": "local",
            "available": true,
            "description": "No container needed. System read-only, writes limited to the workspace and sandbox home, home directory and secrets hidden, network only through the egress proxy (relayed into the sandbox).",
        })),
        Some("wsl") => Some(json!({
            "id": "wsl",
            "label": "bubblewrap in WSL 2 (OS sandbox)",
            "kind": "local",
            "available": true,
            "description": "No container needed. Commands run in your WSL 2 distribution under bubblewrap: system read-only, writes limited to the workspace and sandbox home, home directory and secrets hidden. The trusted network mode blocks all traffic (the egress proxy is not reachable from WSL).",
        })),
        Some("appcontainer") => Some(json!({
            "id": "appcontainer",
            "label": "Windows AppContainer (OS sandbox)",
            "kind": "local",
            "available": true,
            "description": "No container or WSL needed. Commands run in an AppContainer inside a Job Object: files reachable only where the sandbox is granted access (workspace, sandbox home, system directories), home directory and secrets hidden, the whole process tree stopped on timeout. Grants are recorded in the ACLs of those folders. The trusted network mode blocks all traffic (an AppContainer cannot reach the egress proxy).",
        })),
        _ if cfg!(windows) => Some(json!({
            "id": "wsl",
            "label": "bubblewrap in WSL 2 (OS sandbox)",
            "kind": "local",
            "available": false,
            "installHint": "Lightweight isolation without containers. Install WSL 2, then run `sudo apt install bubblewrap` inside the distribution and restart Antre.",
            "installCommand": "wsl --install",
        })),
        _ if cfg!(target_os = "linux") => Some(json!({
            "id": "bubblewrap",
            "label": "Linux bubblewrap (OS sandbox)",
            "kind": "local",
            "available": false,
            "installHint": "Lightweight isolation without containers. Requires unprivileged user namespaces.",
            "installCommand": "sudo apt install bubblewrap",
        })),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detected_backends_are_available() {
        for name in ["seatbelt", "bubblewrap", "wsl", "appcontainer"] {
            let entry = os_sandbox_backend_entry(Some(name));
            assert_eq!(entry.as_ref().map(|e| e["id"].clone()), Some(json!(name)));
            assert_eq!(entry.map(|e| e["available"].clone()), Some(json!(true)));
        }
    }

    #[test]
    fn missing_backend_only_hinted_on_linux_and_windows() {
        let entry = os_sandbox_backend_entry(None);
        if cfg!(any(target_os = "linux", windows)) {
            assert_eq!(entry.map(|e| e["available"].clone()), Some(json!(false)));
        } else {
            assert!(entry.is_none());
        }
    }
}
