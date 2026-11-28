use {
    antre_courier::{Args, router},
    anyhow::Result,
    clap::Parser,
    std::{net::SocketAddr, sync::Arc},
};

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let args = Args::parse();
    let relay = args.build_relay()?;
    tracing::info!(
        apns = relay.apns.is_some(),
        fcm = relay.fcm.is_some(),
        unified_push = relay.unified_push.is_some(),
        open_registration = relay.tokens.is_open(),
        "courier configured"
    );

    let addr = args.listen_addr();
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(%addr, "courier listening");
    axum::serve(
        listener,
        router(Arc::new(relay)).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}
