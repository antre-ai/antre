//! Registration of the device tools, once at start-up.

use std::sync::Arc;

use {
    antre_agents::tool_registry::ToolRegistry,
    antre_config::schema::AntreConfig,
    antre_tools::{approval::ApprovalManager, exec::ApprovalBroadcaster},
};

use {super::grants::DeviceGrants, crate::state::GatewayState};

/// Detect the enabled devices, share them with the panes and register the
/// agent's tools. Missing SDKs only leave the tools out.
pub fn register_tools(
    registry: &mut ToolRegistry,
    state: &Arc<GatewayState>,
    config: &AntreConfig,
    approvals: &Arc<ApprovalManager>,
    broadcaster: &Arc<dyn ApprovalBroadcaster>,
) {
    let grants = Arc::new(DeviceGrants::new(
        Arc::clone(approvals),
        Arc::clone(broadcaster),
    ));
    #[cfg(feature = "emulators")]
    if let Some(emulators) = antre_devices::emulators::Emulators::detect(&config.tools.emulators) {
        let emulators = Arc::new(emulators);
        let _ = state.side_panes.emulators.set(Arc::clone(&emulators));
        registry.register(Box::new(super::emulator_tool::EmulatorTool::new(
            Arc::clone(state),
            emulators,
            Arc::clone(&grants),
            config.tools.emulators.allow_sandboxed_sessions,
        )));
    }
    #[cfg(feature = "desktop-preview")]
    if let Some(desktop) = antre_devices::desktop::Desktop::detect(&config.tools.desktop) {
        let desktop = Arc::new(desktop);
        let _ = state.side_panes.desktop.set(Arc::clone(&desktop));
        registry.register(Box::new(super::desktop_tool::DesktopTool::new(
            Arc::clone(state),
            desktop,
            Arc::clone(&grants),
            config.tools.desktop.allow_sandboxed_sessions,
        )));
    }
    let _ = (registry, state, config, grants);
}
