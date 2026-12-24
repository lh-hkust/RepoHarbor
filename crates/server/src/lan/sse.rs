//! Server-sent events on the LAN listener: ending an event stream when its
//! session ends.
//!
//! An event stream is the one kind of response that lasts longer than a
//! request. When the session of the stream is revoked, the connection it runs
//! on is closed by the listener, and client and server see a connection that
//! broke off. For a client that reads its stream, a cleaner end is possible:
//! this module wraps only the body of an event-stream response, and the wrap
//! ends the stream — the last chunk goes out, the client reads a complete
//! response — as soon as the session's [`CancelToken`] fires.
//!
//! The wrap is the observable half of a revocation, not its guarantee: a
//! client that does not read the response body never makes the wrap poll the
//! body, so the wrap alone would not end anything. The listener closes the
//! connection for every client. Other responses are never wrapped: a wrap
//! turns a body with a known length into one of unknown length, which would
//! cost every JSON response its `Content-Length`.

use std::pin::Pin;
use std::task::{Context, Poll};

use axum::body::{Body, Bytes, HttpBody};
use axum::http::{header, Response};
use hyper::body::{Frame, SizeHint};
use tracing::info;

use crate::lan::audit::sanitize_log_text;
use crate::lan::listener::CancelToken;

/// Whether a response is an event stream.
#[must_use]
pub fn is_event_stream(response: &Response<Body>) -> bool {
    let Some(content_type) = response.headers().get(header::CONTENT_TYPE) else {
        return false;
    };
    content_type
        .to_str()
        .is_ok_and(|value| value.trim_start().starts_with("text/event-stream"))
}

/// Ends the body of an event-stream response when `stream_end` is cancelled.
///
/// Every other response is returned unchanged. `session_id` names the
/// session in the audit line the wrap writes when it ends the stream; it is
/// an identifier, not a credential.
#[must_use]
pub fn end_with_session(
    response: Response<Body>,
    stream_end: CancelToken,
    session_id: String,
) -> Response<Body> {
    if !is_event_stream(&response) {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    // The body may end before its announced length; a length that no longer
    // holds would make the client reject the response.
    parts.headers.remove(header::CONTENT_LENGTH);
    let body = Body::new(EndsWith {
        inner: body,
        stream_end,
        session_id,
    });
    Response::from_parts(parts, body)
}

/// The body of an event stream that ends when its session ends.
struct EndsWith {
    inner: Body,
    stream_end: CancelToken,
    session_id: String,
}

impl HttpBody for EndsWith {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, axum::Error>>> {
        // `Body` is a boxed body, which is unpinned: the wrap is `Unpin` as
        // well and can be unborrowed by reference.
        let this = self.get_mut();
        if this.stream_end.is_cancelled() {
            // A body is not polled again once it ended, so this runs once.
            info!(
                session_id = %sanitize_log_text(&this.session_id),
                "lan: event stream ended because its session ended"
            );
            return Poll::Ready(None);
        }
        Pin::new(&mut this.inner).poll_frame(cx)
    }

    fn size_hint(&self) -> SizeHint {
        self.inner.size_hint()
    }

    fn is_end_stream(&self) -> bool {
        self.stream_end.is_cancelled() || self.inner.is_end_stream()
    }
}
