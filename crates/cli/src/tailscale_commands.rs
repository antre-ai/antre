//! CLI subcommands for Tailscale Serve/Funnel management.

use {anyhow::Result, clap::Subcommand};

use antre_gateway::tailscale::{
    CliTailscaleManager, TailscaleManager, TailscaleMode, validate_tailscale_config,
};

/// Shown before Tailscale Funnel is enabled. Funnel publishes the gateway on
/// the public internet, so the operator must confirm.
const EXPOSE_FUNNEL_PROMPT: &str = "This enables Tailscale Funnel, exposing Antre to the public \
     internet. Anyone with the funnel URL can reach it, so make sure a password or passkey is \
     configured. Enable the funnel?";

#[derive(Subcommand)]
pub enum TailscaleAction {
    /// Show current tailscale serve/funnel status.
    Status,
    /// Enable tailscale serve (tailnet-only HTTPS).
    Serve {
        /// Port to proxy to (defaults to 18789).
        #[arg(long, default_value_t = 18789)]
        port: u16,
    },
    /// Enable tailscale funnel (public HTTPS).
    Funnel {
        /// Port to proxy to (defaults to 18789).
        #[arg(long, default_value_t = 18789)]
        port: u16,
        /// Skip the interactive confirmation (for scripts and automation).
        #[arg(long, short = 'y')]
        yes: bool,
    },
    /// Disable tailscale serve/funnel.
    Disable,
}

pub async fn handle_tailscale(action: TailscaleAction) -> Result<()> {
    let manager = CliTailscaleManager::new();

    match action {
        TailscaleAction::Status => {
            let status = manager.status().await?;
            println!("Mode:         {}", status.mode);
            println!("Tailscale up: {}", status.tailscale_up);
            if let Some(ref hostname) = status.hostname {
                println!("Hostname:     {hostname}");
            }
            if let Some(ref url) = status.url {
                println!("URL:          {url}");
            }
        },
        TailscaleAction::Serve { port } => {
            let config = antre_config::discover_and_load();
            let tls = config.tls_active();
            validate_tailscale_config(TailscaleMode::Serve, "127.0.0.1", false)?;
            manager.enable_serve(port, tls).await?;
            println!("Tailscale serve enabled on port {port}");
            if let Ok(Some(hostname)) = manager.hostname().await {
                println!("URL: https://{hostname}");
            }
        },
        TailscaleAction::Funnel { port, yes } => {
            let config = antre_config::discover_and_load();
            let tls = config.tls_active();
            let has_password = !config.auth.disabled;
            validate_tailscale_config(TailscaleMode::Funnel, "127.0.0.1", has_password)?;
            if !crate::confirm::confirm_on_terminal(yes, EXPOSE_FUNNEL_PROMPT)? {
                println!("Tailscale funnel not enabled.");
                return Ok(());
            }
            manager.enable_funnel(port, tls).await?;
            println!("Tailscale funnel enabled on port {port}");
            if let Ok(Some(hostname)) = manager.hostname().await {
                println!("URL: https://{hostname}");
            }
        },
        TailscaleAction::Disable => {
            manager.disable().await?;
            println!("Tailscale serve/funnel disabled");
        },
    }

    Ok(())
}
