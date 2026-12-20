use antre_gateway::state::GatewayState;

/// Prefixes of the names of the containers that this instance makes: the
/// sandboxes of the sessions, then the browsers.
///
/// The running gateway knows them. The configuration does not: the main agent
/// may have been renamed since the containers were named after it.
pub(crate) fn managed_container_prefixes(gateway: &GatewayState) -> Vec<String> {
    let sandbox_prefix = gateway
        .sandbox_router
        .as_ref()
        .and_then(|router| router.config().container_prefix.clone())
        .or_else(|| {
            let config = gateway.config();
            config.tools.exec.sandbox.container_prefix.clone()
        })
        .unwrap_or_else(|| "antre-sandbox".to_string());
    std::iter::once(sandbox_prefix)
        .chain(gateway.services.browser_container_prefix.clone())
        .collect()
}

pub(crate) fn managed_container_name(gateway: &GatewayState, name: &str) -> bool {
    managed_container_prefixes(gateway)
        .iter()
        .any(|prefix| antre_tools::sandbox::has_container_prefix(name, prefix))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::sync::Arc;

    use {
        antre_gateway::{auth::resolve_auth, services::GatewayServices},
        antre_tools::sandbox::{SandboxConfig, SandboxRouter},
    };

    use super::*;

    fn gateway_of(instance: &str) -> GatewayState {
        let mut services = GatewayServices::noop();
        services.browser_container_prefix = Some(format!("antre-{instance}-browser"));
        let mut gateway =
            Arc::into_inner(GatewayState::new(resolve_auth(None, None), services)).unwrap();
        gateway.sandbox_router = Some(Arc::new(SandboxRouter::new(SandboxConfig {
            container_prefix: Some(format!("antre-{instance}-sandbox")),
            ..Default::default()
        })));
        gateway
    }

    #[test]
    fn manages_the_sandboxes_of_this_instance() {
        let gateway = gateway_of("identity-scoped");
        let apple_name = antre_tools::sandbox::apple_container_name(
            "antre-identity-scoped-sandbox",
            "session-4fc5159e-0cb6-49f2-8eba-553ba3ec897b",
            0,
        );

        assert!(managed_container_name(&gateway, &apple_name));
        for name in [
            "antre-sandbox-unrelated",
            "antre-identity-scoped-sandboxes-db",
            "antre-work-sandbox-session-1",
        ] {
            assert!(!managed_container_name(&gateway, name), "{name}");
        }
    }

    #[test]
    fn manages_the_browsers_of_this_instance() {
        let gateway = gateway_of("main");

        for name in [
            "antre-main-browser-4fc5159e0cb649f28eba553ba3ec897b",
            "antre-main-browser-canvas-4fc5159e0cb649f28eba553ba3ec897b",
        ] {
            assert!(managed_container_name(&gateway, name), "{name}");
        }
        for name in [
            "antre-browser-4fc5159e0cb649f28eba553ba3ec897b",
            "antre-work-browser-4fc5159e0cb649f28eba553ba3ec897b",
            "antre-main-browsers-db",
            "browserless",
        ] {
            assert!(!managed_container_name(&gateway, name), "{name}");
        }
    }

    #[test]
    fn falls_back_to_the_configured_sandbox_prefix() {
        let gateway = GatewayState::new(resolve_auth(None, None), GatewayServices::noop());
        assert_eq!(managed_container_prefixes(&gateway), ["antre-sandbox"]);

        let mut config = antre_config::AntreConfig::default();
        config.tools.exec.sandbox.container_prefix = Some("my-sandbox".to_string());
        gateway.replace_config(config);
        assert_eq!(managed_container_prefixes(&gateway), ["my-sandbox"]);
    }
}
