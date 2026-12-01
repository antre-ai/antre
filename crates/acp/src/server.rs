//! Transport wiring: run a [`AntreAgent`] over a byte stream.
//!
//! # stdout is the wire
//!
//! When served over stdio, stdout carries JSON-RPC framing and nothing else. A
//! stray `println!`, or a `tracing` subscriber whose writer defaults to stdout,
//! corrupts the stream and the client disconnects with a parse error. Callers
//! must point logging at stderr before calling [`run_stdio`] — see
//! `antre acp` in the CLI, and the `stdout_is_only_protocol_framing` test.

use std::{sync::Arc, time::Duration};

use tokio::io::{AsyncRead, AsyncWrite};

use crate::{
    agent::AntreAgent,
    backend::AcpBackend,
    transport::{LineLimits, bounded_lines},
};

/// Maximum size of one newline-delimited JSON-RPC message.
pub const MAX_JSON_RPC_FRAME_BYTES: usize = 4 * 1024 * 1024;

/// Output that may wait for a slow client before the connection is dropped.
pub const MAX_BUFFERED_OUTPUT_BYTES: usize = 16 * 1024 * 1024;

/// How long queued output may take to reach the client once its input closed.
const OUTPUT_DRAIN_TIMEOUT: Duration = Duration::from_secs(2);

/// Serves one client over the given streams until its input closes.
pub async fn serve<R, W>(backend: Arc<dyn AcpBackend>, input: R, output: W) -> anyhow::Result<()>
where
    R: AsyncRead + Send + 'static,
    W: AsyncWrite + Send + 'static,
{
    let (transport, drain) = bounded_lines(
        input,
        output,
        LineLimits::new(MAX_JSON_RPC_FRAME_BYTES, MAX_BUFFERED_OUTPUT_BYTES),
    );
    let agent = Arc::new(AntreAgent::new(Arc::clone(&backend)));
    let result = agent
        .serve(transport)
        .await
        .map_err(|error| anyhow::anyhow!("ACP connection failed: {error}"));
    // A client that closed its input may also have stopped reading; the
    // backend still has to shut down.
    #[cfg_attr(not(feature = "tracing"), allow(unused_variables))]
    if let Err(error) = drain.finish(OUTPUT_DRAIN_TIMEOUT).await {
        #[cfg(feature = "tracing")]
        tracing::debug!(%error, "ACP output was not fully written");
    }
    let shutdown = backend.shutdown().await;
    result.and(shutdown)
}

/// Serves one client over stdio.
///
/// Logging must already be pointed away from stdout.
pub async fn run_stdio(backend: Arc<dyn AcpBackend>) -> anyhow::Result<()> {
    serve(backend, tokio::io::stdin(), tokio::io::stdout()).await
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::{
        pin::Pin,
        task::{Context, Poll},
        time::Duration,
    };

    use tokio::{io::AsyncWriteExt, sync::oneshot};

    use {super::*, crate::echo::EchoBackend, std::io};

    struct BlockingOutput {
        started: Option<oneshot::Sender<()>>,
    }

    impl AsyncWrite for BlockingOutput {
        fn poll_write(
            mut self: Pin<&mut Self>,
            _cx: &mut Context<'_>,
            _bytes: &[u8],
        ) -> Poll<io::Result<usize>> {
            if let Some(started) = self.started.take() {
                let _ = started.send(());
            }
            Poll::Pending
        }

        fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
            Poll::Ready(Ok(()))
        }

        fn poll_shutdown(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
            Poll::Ready(Ok(()))
        }
    }

    #[tokio::test]
    async fn oversized_json_rpc_frames_end_the_connection() {
        let (mut input, server_input) = tokio::io::duplex(64 * 1024);
        let (server_output, _output) = tokio::io::duplex(64 * 1024);
        let server = tokio::spawn(serve(
            Arc::new(EchoBackend::new()),
            server_input,
            server_output,
        ));
        let write = tokio::spawn(async move {
            let _ = input
                .write_all(&vec![b'x'; MAX_JSON_RPC_FRAME_BYTES + 1])
                .await;
            let _ = input.write_all(b"\n").await;
            input
        });
        let result = tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .expect("server stops on an oversized frame")
            .expect("server task");
        assert!(result.is_err());
        drop(write.await);
    }

    #[tokio::test]
    async fn blocked_output_does_not_prevent_eof_shutdown() {
        let (mut input, server_input) = tokio::io::duplex(1024);
        let (started_tx, started_rx) = oneshot::channel();
        let server = tokio::spawn(serve(
            Arc::new(EchoBackend::new()),
            server_input,
            BlockingOutput {
                started: Some(started_tx),
            },
        ));

        input
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"unknown\",\"params\":{}}\n")
            .await
            .expect("write request");
        tokio::time::timeout(Duration::from_secs(1), started_rx)
            .await
            .expect("output write started")
            .expect("output signal");

        input.shutdown().await.expect("close input");
        let result = tokio::time::timeout(OUTPUT_DRAIN_TIMEOUT * 2, server)
            .await
            .expect("server stops after EOF")
            .expect("server task");
        assert!(result.is_ok());
    }
}
