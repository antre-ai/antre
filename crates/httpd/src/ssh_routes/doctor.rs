//! Checks of the remote execution setup, shown on the Nodes page.

use {
    antre_gateway::auth::{SshAuthMode, SshTargetEntry},
    serde::Serialize,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum CheckLevel {
    Ok,
    Warn,
    Error,
}

/// What a check found, with the values its sentence names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", content = "params", rename_all = "camelCase")]
pub(super) enum Finding {
    ExecLocal,
    ExecSsh,
    ExecNode,
    SshClientFound,
    SshClientMissing,
    ManagedTarget {
        label: String,
        target: String,
    },
    LegacyTarget {
        target: String,
    },
    NoTarget,
    HostNotPinned,
    VaultLocked,
    NoNodeConnected,
    DefaultNode {
        node: String,
    },
    NoDefaultNode,
    LocalOnly,
    NothingConfigured,
    #[serde(rename_all = "camelCase")]
    Inventory {
        keys: usize,
        targets: usize,
        pinned_targets: usize,
        encrypted_keys: usize,
    },
}

impl Finding {
    fn id(&self) -> &'static str {
        match self {
            Self::ExecLocal | Self::ExecSsh | Self::ExecNode => "exec-host",
            Self::SshClientFound | Self::SshClientMissing => "ssh-binary",
            Self::ManagedTarget { .. } | Self::LegacyTarget { .. } | Self::NoTarget => "ssh-route",
            Self::HostNotPinned => "ssh-host-pinning",
            Self::VaultLocked => "managed-key-vault",
            Self::NoNodeConnected | Self::DefaultNode { .. } | Self::NoDefaultNode => {
                "paired-node-route"
            },
            Self::LocalOnly => "local-route",
            Self::NothingConfigured => "ssh-onboarding",
            Self::Inventory { .. } => "ssh-inventory",
        }
    }

    fn level(&self) -> CheckLevel {
        match self {
            Self::ExecLocal
            | Self::ExecSsh
            | Self::ExecNode
            | Self::SshClientFound
            | Self::ManagedTarget { .. }
            | Self::DefaultNode { .. }
            | Self::Inventory { .. } => CheckLevel::Ok,
            Self::LegacyTarget { .. }
            | Self::HostNotPinned
            | Self::NoDefaultNode
            | Self::LocalOnly
            | Self::NothingConfigured => CheckLevel::Warn,
            Self::SshClientMissing | Self::NoTarget | Self::VaultLocked | Self::NoNodeConnected => {
                CheckLevel::Error
            },
        }
    }

    fn title(&self) -> &'static str {
        match self {
            Self::ExecLocal | Self::ExecSsh | Self::ExecNode => "Execution backend",
            Self::SshClientFound | Self::SshClientMissing => "SSH client",
            Self::ManagedTarget { .. } | Self::LegacyTarget { .. } | Self::NoTarget => {
                "Active SSH route"
            },
            Self::HostNotPinned => "Host verification",
            Self::VaultLocked => "Managed key access",
            Self::NoNodeConnected | Self::DefaultNode { .. } | Self::NoDefaultNode => {
                "Paired node route"
            },
            Self::LocalOnly => "Remote exec route",
            Self::NothingConfigured => "SSH onboarding",
            Self::Inventory { .. } => "Managed SSH inventory",
        }
    }

    fn message(&self) -> String {
        match self {
            Self::ExecLocal => "Remote exec is currently running locally.".into(),
            Self::ExecSsh => "Remote exec is currently routed through SSH.".into(),
            Self::ExecNode => "Remote exec is currently routed through paired nodes.".into(),
            Self::SshClientFound => "System ssh client is available.".into(),
            Self::SshClientMissing => "System ssh client is not available in PATH.".into(),
            Self::ManagedTarget { label, target } => {
                format!("Using managed target '{label}' ({target})")
            },
            Self::LegacyTarget { target } => format!("Using legacy config target '{target}'."),
            Self::NoTarget => "SSH execution is enabled, but no target is configured.".into(),
            Self::HostNotPinned => {
                "The active SSH target does not have a pinned host key.".into()
            },
            Self::VaultLocked => {
                "The active SSH route uses a managed key, but the vault is locked.".into()
            },
            Self::NoNodeConnected => {
                "Remote exec is set to use paired nodes, but none are connected.".into()
            },
            Self::DefaultNode { node } => format!("Default node preference is '{node}'."),
            Self::NoDefaultNode => {
                "Paired nodes are available, but no default node is configured.".into()
            },
            Self::LocalOnly => "The current backend is local, so SSH and node targets are only available when selected explicitly.".into(),
            Self::NothingConfigured => "No SSH targets are configured yet.".into(),
            Self::Inventory {
                keys,
                targets,
                pinned_targets,
                encrypted_keys,
            } => format!(
                "{keys} key(s), {targets} target(s), {pinned_targets} pinned target(s), {encrypted_keys} encrypted key(s)."
            ),
        }
    }

    fn hint(&self) -> Option<&'static str> {
        match self {
            Self::ExecLocal | Self::ExecSsh | Self::ExecNode => {
                Some("Change this from the chat node picker, or in tools.exec.host.")
            },
            Self::SshClientMissing => {
                Some("Install OpenSSH or fix PATH before using SSH execution targets.")
            },
            Self::LegacyTarget { .. } => Some(
                "Move this into Settings → SSH if you want named targets, testing, and managed deploy keys.",
            ),
            Self::NoTarget => Some("Add a target in Settings → SSH or set tools.exec.ssh_target."),
            Self::HostNotPinned => Some(
                "Paste a known_hosts line into Settings → SSH to force strict host-key verification for this target.",
            ),
            Self::VaultLocked => Some(
                "Unlock the vault in Settings → Encryption before testing or using this target.",
            ),
            Self::NoNodeConnected => Some(
                "Generate a connection token from the Nodes page or switch tools.exec.host back to local.",
            ),
            Self::NoDefaultNode => {
                Some("Select a node from chat or set tools.exec.node if you want a fixed default.")
            },
            Self::LocalOnly => {
                Some("Switch tools.exec.host if you want remote execution by default.")
            },
            Self::NothingConfigured => Some(
                "Generate a deploy key in Settings → SSH, copy the public key to the remote host, then add a named target.",
            ),
            Self::SshClientFound
            | Self::ManagedTarget { .. }
            | Self::DefaultNode { .. }
            | Self::Inventory { .. } => None,
        }
    }
}

/// `code` and `params` say what `message` and `hint` say, for a client that
/// writes them in its own language.
#[derive(Clone, Serialize)]
pub struct SshDoctorCheck {
    id: &'static str,
    level: CheckLevel,
    title: &'static str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    hint: Option<&'static str>,
    #[serde(flatten)]
    finding: Finding,
}

impl From<Finding> for SshDoctorCheck {
    fn from(finding: Finding) -> Self {
        Self {
            id: finding.id(),
            level: finding.level(),
            title: finding.title(),
            message: finding.message(),
            hint: finding.hint(),
            finding,
        }
    }
}

#[derive(Default)]
pub(super) struct DoctorInputs<'a> {
    pub exec_host: &'a str,
    pub ssh_binary_available: bool,
    pub paired_node_count: usize,
    pub managed_target_count: usize,
    pub pinned_target_count: usize,
    pub managed_key_count: usize,
    pub encrypted_key_count: usize,
    pub configured_node: Option<&'a str>,
    pub legacy_target: Option<&'a str>,
    pub default_target: Option<&'a SshTargetEntry>,
    pub vault_is_unsealed: bool,
}

pub(super) fn build_doctor_checks(input: &DoctorInputs<'_>) -> Vec<SshDoctorCheck> {
    let mut findings = vec![
        match input.exec_host {
            "ssh" => Finding::ExecSsh,
            "node" => Finding::ExecNode,
            _ => Finding::ExecLocal,
        },
        if input.ssh_binary_available {
            Finding::SshClientFound
        } else {
            Finding::SshClientMissing
        },
    ];

    match input.exec_host {
        "ssh" => findings.extend(ssh_findings(input)),
        "node" => findings.push(match input.configured_node {
            _ if input.paired_node_count == 0 => Finding::NoNodeConnected,
            Some(node) => Finding::DefaultNode { node: node.into() },
            None => Finding::NoDefaultNode,
        }),
        _ => findings.push(Finding::LocalOnly),
    }

    if input.managed_key_count == 0
        && input.managed_target_count == 0
        && input.legacy_target.is_none()
    {
        findings.push(Finding::NothingConfigured);
    } else if input.managed_target_count > 0 {
        findings.push(Finding::Inventory {
            keys: input.managed_key_count,
            targets: input.managed_target_count,
            pinned_targets: input.pinned_target_count,
            encrypted_keys: input.encrypted_key_count,
        });
    }

    findings.into_iter().map(SshDoctorCheck::from).collect()
}

fn ssh_findings(input: &DoctorInputs<'_>) -> Vec<Finding> {
    let Some(target) = input.default_target else {
        return vec![match input.legacy_target {
            Some(target) => Finding::LegacyTarget {
                target: target.into(),
            },
            None => Finding::NoTarget,
        }];
    };
    let mut findings = vec![Finding::ManagedTarget {
        label: target.label.clone(),
        target: target.target.clone(),
    }];
    if target.known_host.is_none() {
        findings.push(Finding::HostNotPinned);
    }
    if target.auth_mode == SshAuthMode::Managed
        && input.encrypted_key_count > 0
        && !input.vault_is_unsealed
    {
        findings.push(Finding::VaultLocked);
    }
    findings
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use {super::*, serde_json::json};

    fn target(auth_mode: SshAuthMode) -> SshTargetEntry {
        SshTargetEntry {
            id: 1,
            label: "prod".to_string(),
            target: "deploy@example.com".to_string(),
            port: None,
            known_host: None,
            auth_mode,
            key_id: None,
            key_name: None,
            is_default: true,
            created_at: "2026-03-28T00:00:00Z".to_string(),
            updated_at: "2026-03-28T00:00:00Z".to_string(),
        }
    }

    fn found(input: &DoctorInputs<'_>) -> Vec<Finding> {
        build_doctor_checks(input)
            .into_iter()
            .map(|check| check.finding)
            .collect()
    }

    #[test]
    fn a_missing_target_is_an_error() {
        let checks = build_doctor_checks(&DoctorInputs {
            exec_host: "ssh",
            ssh_binary_available: true,
            ..DoctorInputs::default()
        });
        assert!(
            checks
                .iter()
                .any(|check| check.id == "ssh-route" && check.level == CheckLevel::Error)
        );
    }

    #[test]
    fn a_locked_vault_is_an_error_for_a_managed_route() {
        let default_target = target(SshAuthMode::Managed);
        let input = DoctorInputs {
            exec_host: "ssh",
            ssh_binary_available: true,
            managed_target_count: 1,
            managed_key_count: 1,
            encrypted_key_count: 1,
            default_target: Some(&default_target),
            ..DoctorInputs::default()
        };
        let locked = build_doctor_checks(&input)
            .into_iter()
            .find(|check| check.id == "managed-key-vault")
            .unwrap();
        assert_eq!(locked.level, CheckLevel::Error);
        assert!(
            !found(&DoctorInputs {
                vault_is_unsealed: true,
                ..input
            })
            .contains(&Finding::VaultLocked)
        );
    }

    #[test]
    fn an_unpinned_target_is_a_warning() {
        let default_target = target(SshAuthMode::System);
        let checks = build_doctor_checks(&DoctorInputs {
            exec_host: "ssh",
            ssh_binary_available: true,
            managed_target_count: 1,
            default_target: Some(&default_target),
            ..DoctorInputs::default()
        });
        assert!(
            checks
                .iter()
                .any(|check| check.id == "ssh-host-pinning" && check.level == CheckLevel::Warn)
        );
    }

    #[test]
    fn each_backend_has_its_own_findings() {
        assert_eq!(found(&DoctorInputs::default()), [
            Finding::ExecLocal,
            Finding::SshClientMissing,
            Finding::LocalOnly,
            Finding::NothingConfigured,
        ]);
        let node = DoctorInputs {
            exec_host: "node",
            ssh_binary_available: true,
            configured_node: Some("studio"),
            managed_key_count: 1,
            ..DoctorInputs::default()
        };
        assert_eq!(found(&node), [
            Finding::ExecNode,
            Finding::SshClientFound,
            Finding::NoNodeConnected,
        ]);
        assert_eq!(
            found(&DoctorInputs {
                paired_node_count: 1,
                ..node
            })[2],
            Finding::DefaultNode {
                node: "studio".into()
            }
        );
        assert_eq!(
            found(&DoctorInputs {
                exec_host: "ssh",
                legacy_target: Some("old-box"),
                ..DoctorInputs::default()
            })[2],
            Finding::LegacyTarget {
                target: "old-box".into()
            }
        );
    }

    #[test]
    fn a_check_is_sent_with_its_code_and_values() {
        let default_target = target(SshAuthMode::System);
        let checks = serde_json::to_value(build_doctor_checks(&DoctorInputs {
            exec_host: "ssh",
            ssh_binary_available: true,
            managed_target_count: 2,
            pinned_target_count: 1,
            managed_key_count: 3,
            default_target: Some(&default_target),
            ..DoctorInputs::default()
        }))
        .unwrap();
        assert_eq!(
            checks[0],
            json!({
                "id": "exec-host",
                "level": "ok",
                "title": "Execution backend",
                "message": "Remote exec is currently routed through SSH.",
                "hint": "Change this from the chat node picker, or in tools.exec.host.",
                "code": "execSsh",
            })
        );
        assert_eq!(checks[2]["code"], "managedTarget");
        assert_eq!(
            checks[2]["params"],
            json!({"label": "prod", "target": "deploy@example.com"})
        );
        assert_eq!(
            checks[4]["params"],
            json!({"keys": 3, "targets": 2, "pinnedTargets": 1, "encryptedKeys": 0})
        );
    }
}
