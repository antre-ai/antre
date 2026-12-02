use {
    antre_channels::{ChannelEvent, ChannelMessageMeta, ChannelReplyTarget, Result},
    async_trait::async_trait,
};

use super::*;

struct NoopSink;

#[async_trait]
impl ChannelEventSink for NoopSink {
    async fn emit(&self, _event: ChannelEvent) {}

    async fn dispatch_to_chat(
        &self,
        _text: &str,
        _reply_to: ChannelReplyTarget,
        _meta: ChannelMessageMeta,
    ) {
    }

    async fn dispatch_command(
        &self,
        _command: &str,
        _reply_to: ChannelReplyTarget,
        _sender_id: Option<&str>,
    ) -> Result<String> {
        Ok(String::new())
    }

    async fn request_disable_account(&self, _channel_type: &str, _account_id: &str, _reason: &str) {
    }
}

#[tokio::test]
async fn an_unreachable_daemon_does_not_stop_the_account_from_starting() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").ok();
    let port = listener
        .as_ref()
        .and_then(|listener| listener.local_addr().ok())
        .map_or(9, |addr| addr.port());
    drop(listener);

    let mut plugin = SignalPlugin::new().with_event_sink(Arc::new(NoopSink));
    let config = serde_json::json!({ "http_url": format!("http://127.0.0.1:{port}") });
    let started = plugin.start_account("phone", config).await;
    assert!(started.is_ok(), "{started:?}");
    assert!(plugin.has_account("phone"));
    let stopped = plugin.stop_account("phone").await;
    assert!(stopped.is_ok());
    assert!(!plugin.has_account("phone"));
}
