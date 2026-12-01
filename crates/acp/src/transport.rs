//! Newline-delimited JSON-RPC over a byte stream, with resource limits.
//!
//! `agent_client_protocol`'s own byte-stream adapter reads lines of any length
//! and queues outgoing frames without limit, and its reactive connection waits
//! for queued output to reach the sink before it returns. A peer that stops
//! reading would therefore grow our memory forever and keep the connection
//! alive after its input closed. [`bounded_lines`] wraps the stream in the
//! SDK's [`acp::Lines`] adapter so that:
//!
//! - an incoming line longer than [`LineLimits::max_frame_bytes`] ends the
//!   connection,
//! - outgoing lines wait in a queue capped at
//!   [`LineLimits::max_buffered_outgoing_bytes`], and a full queue ends the
//!   connection instead of blocking the protocol,
//! - a dedicated writer task owns the output, so reading input and reaching
//!   EOF never wait on a blocked output.

use std::{
    io,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use {
    agent_client_protocol as acp,
    futures::{Sink, Stream, StreamExt},
    tokio::{
        io::{AsyncRead, AsyncWrite, AsyncWriteExt},
        sync::mpsc,
        task::JoinHandle,
    },
    tokio_util::codec::{AnyDelimiterCodec, AnyDelimiterCodecError, FramedRead},
};

/// Byte limits for one connection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LineLimits {
    /// Longest accepted line in either direction, newline excluded.
    pub max_frame_bytes: usize,
    /// Most bytes waiting to be written before the connection is closed.
    pub max_buffered_outgoing_bytes: usize,
}

impl LineLimits {
    #[must_use]
    pub const fn new(max_frame_bytes: usize, max_buffered_outgoing_bytes: usize) -> Self {
        Self {
            max_frame_bytes,
            max_buffered_outgoing_bytes,
        }
    }
}

/// Owns the writer task of a [`bounded_lines`] transport.
#[derive(Debug)]
#[must_use = "dropping the drain detaches the writer; call `finish` to flush or abort it"]
pub struct OutputDrain {
    writer: JoinHandle<io::Result<()>>,
}

impl OutputDrain {
    /// Waits up to `timeout` for queued output to be written, then aborts the
    /// writer. Call it after the connection future has returned, so the queue
    /// is closed and the writer can finish.
    pub async fn finish(self, timeout: Duration) -> io::Result<()> {
        let mut writer = self.writer;
        match tokio::time::timeout(timeout, &mut writer).await {
            Ok(Ok(result)) => result,
            Ok(Err(error)) => Err(io::Error::other(error)),
            Err(_) => {
                writer.abort();
                Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    "peer stopped reading before queued output was written",
                ))
            },
        }
    }
}

/// Builds an [`acp::Lines`] transport over `input` and `output`.
///
/// The writer runs on the current Tokio runtime as soon as this is called.
pub fn bounded_lines<R, W>(
    input: R,
    output: W,
    limits: LineLimits,
) -> (
    acp::Lines<
        impl Sink<String, Error = io::Error> + Send + 'static,
        impl Stream<Item = io::Result<String>> + Send + 'static,
    >,
    OutputDrain,
)
where
    R: AsyncRead + Send + 'static,
    W: AsyncWrite + Send + 'static,
{
    let (lines_tx, lines_rx) = mpsc::unbounded_channel();
    let queued = Arc::new(AtomicUsize::new(0));
    let writer = tokio::spawn(write_lines(output, lines_rx, Arc::clone(&queued)));
    let sink = futures::sink::unfold(
        OutgoingQueue {
            lines_tx,
            queued,
            limits,
        },
        async |queue, line: String| {
            queue.push(line)?;
            Ok::<_, io::Error>(queue)
        },
    );
    (
        acp::Lines::new(sink, incoming_lines(input, limits.max_frame_bytes)),
        OutputDrain { writer },
    )
}

struct OutgoingQueue {
    lines_tx: mpsc::UnboundedSender<String>,
    queued: Arc<AtomicUsize>,
    limits: LineLimits,
}

impl OutgoingQueue {
    fn push(&self, line: String) -> io::Result<()> {
        if line.len() > self.limits.max_frame_bytes {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!(
                    "outgoing JSON-RPC frame exceeds {} bytes",
                    self.limits.max_frame_bytes
                ),
            ));
        }
        let bytes = line.len().saturating_add(1);
        self.queued
            .fetch_update(Ordering::AcqRel, Ordering::Acquire, |used| {
                used.checked_add(bytes)
                    .filter(|total| *total <= self.limits.max_buffered_outgoing_bytes)
            })
            .map_err(|_| {
                io::Error::new(
                    io::ErrorKind::WouldBlock,
                    format!(
                        "peer stopped reading: more than {} bytes of output are queued",
                        self.limits.max_buffered_outgoing_bytes
                    ),
                )
            })?;
        self.lines_tx.send(line).map_err(|_| {
            self.queued.fetch_sub(bytes, Ordering::AcqRel);
            io::Error::new(io::ErrorKind::BrokenPipe, "output writer stopped")
        })
    }
}

async fn write_lines<W>(
    output: W,
    mut lines_rx: mpsc::UnboundedReceiver<String>,
    queued: Arc<AtomicUsize>,
) -> io::Result<()>
where
    W: AsyncWrite,
{
    let mut output = std::pin::pin!(output);
    while let Some(line) = lines_rx.recv().await {
        let bytes = line.len().saturating_add(1);
        let mut frame = line.into_bytes();
        frame.push(b'\n');
        output.write_all(&frame).await?;
        output.flush().await?;
        queued.fetch_sub(bytes, Ordering::AcqRel);
    }
    // Closing our end tells a child agent that its stdin reached EOF.
    output.shutdown().await
}

fn incoming_lines<R>(
    input: R,
    max_frame_bytes: usize,
) -> impl Stream<Item = io::Result<String>> + Send + 'static
where
    R: AsyncRead + Send + 'static,
{
    let codec = AnyDelimiterCodec::new_with_max_length(b"\n".to_vec(), Vec::new(), max_frame_bytes);
    FramedRead::new(input, codec).map(|frame| {
        let frame = frame.map_err(|error| match error {
            AnyDelimiterCodecError::MaxChunkLengthExceeded => io::Error::new(
                io::ErrorKind::InvalidData,
                "incoming JSON-RPC frame is too large",
            ),
            AnyDelimiterCodecError::Io(error) => error,
        })?;
        let frame = frame.strip_suffix(b"\r").unwrap_or(&frame);
        // Like the SDK's own reader: one bad byte must not end the connection.
        Ok(String::from_utf8_lossy(frame).into_owned())
    })
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used)]
mod tests {
    use {
        super::*,
        futures::TryStreamExt,
        std::{
            pin::Pin,
            task::{Context, Poll},
        },
        tokio::io::AsyncReadExt,
    };

    const LIMITS: LineLimits = LineLimits::new(64, 256);

    struct BlockedOutput;

    impl AsyncWrite for BlockedOutput {
        fn poll_write(
            self: Pin<&mut Self>,
            _cx: &mut Context<'_>,
            _bytes: &[u8],
        ) -> Poll<io::Result<usize>> {
            Poll::Pending
        }

        fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
            Poll::Pending
        }

        fn poll_shutdown(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
            Poll::Pending
        }
    }

    #[tokio::test]
    async fn incoming_lines_strip_endings_and_replace_invalid_utf8() {
        let input: &[u8] = b"one\r\ntw\xffo\nlast";
        let lines: Vec<String> = incoming_lines(input, 64).try_collect().await.unwrap();
        assert_eq!(lines, ["one", "tw\u{fffd}o", "last"]);
    }

    #[tokio::test]
    async fn oversized_incoming_frames_end_the_stream() {
        let mut input = vec![b'x'; 65];
        input.push(b'\n');
        let error = incoming_lines(io::Cursor::new(input), 64)
            .try_collect::<Vec<_>>()
            .await
            .expect_err("oversized frame");
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
    }

    #[tokio::test]
    async fn a_frame_at_the_limit_is_accepted() {
        let mut input = vec![b'x'; 64];
        input.push(b'\n');
        let lines: Vec<String> = incoming_lines(io::Cursor::new(input), 64)
            .try_collect()
            .await
            .unwrap();
        assert_eq!(lines[0].len(), 64);
    }

    #[tokio::test]
    async fn written_lines_reach_the_output_and_close_it() {
        let (output, mut reader) = tokio::io::duplex(1024);
        let (lines_tx, lines_rx) = mpsc::unbounded_channel();
        let queued = Arc::new(AtomicUsize::new(0));
        let queue = OutgoingQueue {
            lines_tx,
            queued: Arc::clone(&queued),
            limits: LIMITS,
        };
        queue.push("{\"a\":1}".to_string()).unwrap();
        drop(queue);
        write_lines(output, lines_rx, Arc::clone(&queued))
            .await
            .unwrap();
        let mut written = String::new();
        reader.read_to_string(&mut written).await.unwrap();
        assert_eq!(written, "{\"a\":1}\n");
        assert_eq!(queued.load(Ordering::Acquire), 0);
    }

    #[tokio::test]
    async fn a_reader_that_stops_reading_fills_the_budget_instead_of_memory() {
        let (lines_tx, _lines_rx) = mpsc::unbounded_channel();
        let queue = OutgoingQueue {
            lines_tx,
            queued: Arc::new(AtomicUsize::new(0)),
            limits: LIMITS,
        };
        let line = "x".repeat(60);
        for _ in 0..4 {
            queue.push(line.clone()).unwrap();
        }
        let error = queue.push(line).expect_err("budget exhausted");
        assert_eq!(error.kind(), io::ErrorKind::WouldBlock);
    }

    #[tokio::test]
    async fn oversized_outgoing_frames_are_refused() {
        let (lines_tx, _lines_rx) = mpsc::unbounded_channel();
        let queue = OutgoingQueue {
            lines_tx,
            queued: Arc::new(AtomicUsize::new(0)),
            limits: LIMITS,
        };
        let error = queue.push("x".repeat(65)).expect_err("frame too large");
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
    }

    #[tokio::test]
    async fn finishing_a_blocked_writer_gives_up_after_the_timeout() {
        let (transport, drain) = bounded_lines(tokio::io::empty(), BlockedOutput, LIMITS);
        // Dropping the transport closes the queue; the writer then blocks on
        // shutting the output down.
        drop(transport);
        let error = drain
            .finish(Duration::from_millis(20))
            .await
            .expect_err("writer is blocked");
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);
    }
}
