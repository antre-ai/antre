//! The write side of a gateway WebSocket, with a heartbeat.
//!
//! Reverse proxies and load balancers close WebSocket connections that stay
//! silent past their idle timeout (often 60 s; some go lower). The gateway's
//! `tick` event only reaches clients subscribed to it, so the write loop also
//! sends a protocol-level Ping when nothing has been written for
//! [`HEARTBEAT_INTERVAL`]. Browsers answer Pings on their own.

use std::time::Duration;

use {
    axum::extract::ws::Message,
    futures::{Sink, SinkExt},
    tokio::sync::mpsc,
};

/// Well under common proxy idle timeouts (Caddy, nginx, Cloudflare, ALB).
pub const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(20);

/// Forward frames from `frames` to `sink`, and Ping after `interval` without
/// a write. Ends when `frames` closes or the sink fails.
pub async fn write_loop<S>(mut sink: S, mut frames: mpsc::Receiver<String>, interval: Duration)
where
    S: Sink<Message> + Unpin,
{
    loop {
        let message = match tokio::time::timeout(interval, frames.recv()).await {
            Ok(Some(text)) => Message::Text(text.into()),
            Ok(None) => return,
            Err(_) => Message::Ping(Vec::new().into()),
        };
        if sink.send(message).await.is_err() {
            return;
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use {super::*, futures::StreamExt};

    const SHORT: Duration = Duration::from_millis(30);

    fn sink() -> (
        futures::channel::mpsc::UnboundedSender<Message>,
        futures::channel::mpsc::UnboundedReceiver<Message>,
    ) {
        futures::channel::mpsc::unbounded()
    }

    #[tokio::test]
    async fn an_idle_connection_gets_pings() {
        let (out, mut sent) = sink();
        let (_frames_tx, frames) = mpsc::channel::<String>(4);
        let task = tokio::spawn(write_loop(out, frames, SHORT));

        for _ in 0..2 {
            let message = tokio::time::timeout(SHORT * 10, sent.next())
                .await
                .expect("a ping before the deadline")
                .expect("sink open");
            assert!(matches!(message, Message::Ping(_)), "got {message:?}");
        }
        task.abort();
    }

    #[tokio::test]
    async fn frames_are_forwarded_in_order_and_delay_the_ping() {
        let (out, mut sent) = sink();
        let (frames_tx, frames) = mpsc::channel::<String>(4);
        let task = tokio::spawn(write_loop(out, frames, Duration::from_secs(3600)));

        frames_tx.send("one".into()).await.unwrap();
        frames_tx.send("two".into()).await.unwrap();
        for expected in ["one", "two"] {
            match sent.next().await.unwrap() {
                Message::Text(text) => assert_eq!(text.as_str(), expected),
                other => panic!("expected text, got {other:?}"),
            }
        }
        assert!(
            tokio::time::timeout(SHORT * 3, sent.next()).await.is_err(),
            "no ping before the interval"
        );
        task.abort();
    }

    #[tokio::test]
    async fn the_loop_ends_when_the_connection_drops_its_sender() {
        let (out, _sent) = sink();
        let (frames_tx, frames) = mpsc::channel::<String>(4);
        let task = tokio::spawn(write_loop(out, frames, SHORT));
        drop(frames_tx);
        tokio::time::timeout(SHORT * 10, task)
            .await
            .expect("loop ended")
            .unwrap();
    }

    #[tokio::test]
    async fn the_loop_ends_when_the_socket_is_gone() {
        let (out, sent) = sink();
        drop(sent);
        let (_frames_tx, frames) = mpsc::channel::<String>(4);
        let task = tokio::spawn(write_loop(out, frames, SHORT));
        tokio::time::timeout(SHORT * 10, task)
            .await
            .expect("loop ended on the failed ping")
            .unwrap();
    }
}
