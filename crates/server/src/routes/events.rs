use crate::state::AppState;
use axum::extract::State;
use axum::response::sse::{Event, KeepAlive, Sse};
use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

pub async fn event_stream(
    State(state): State<Arc<AppState>>,
) -> Sse<impl tokio_stream::Stream<Item = Result<Event, Infallible>>> {
    let mut rx = state.event_broadcaster.subscribe();

    let stream = async_stream::stream! {
        yield Ok(Event::default()
            .event("connected")
            .data(r#"{"status":"connected"}"#));

        loop {
            let timeout = tokio::time::sleep(Duration::from_secs(30));
            tokio::pin!(timeout);
            tokio::select! {
                recv_result = rx.recv() => {
                    match recv_result {
                        Ok(event) => {
                            let payload = serde_json::to_string(&event).unwrap_or_else(|_| "{}".to_string());
                            yield Ok(Event::default()
                                .event(&event.event_type)
                                .data(payload));
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                            tracing::warn!("SSE: event stream receiver lagged by {} messages", n);
                            continue;
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                            break;
                        }
                    }
                }
                _ = &mut timeout => {
                    yield Ok(Event::default().comment("heartbeat"));
                }
            }
        }
    };

    Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(30))
            .text("heartbeat"),
    )
}
