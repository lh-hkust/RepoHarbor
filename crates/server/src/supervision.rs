//! Panic supervision for the resident tasks of the server (T19).
//!
//! A resident task runs for the whole life of the process: the event
//! bridge, the notification persistence and the tray language relay.
//! `tokio::spawn` contains a panic, but nothing else looks at the task
//! afterwards, so a panic used to leave it dead and its feature silently
//! stopped working until the service restarted.

use futures_util::FutureExt;
use std::future::Future;
use std::panic::AssertUnwindSafe;
use std::time::Duration;

/// How long a panicked resident task waits before it is started again. A
/// task that panics on every run then fails at most once per period
/// instead of spinning.
const RESTART_DELAY: Duration = Duration::from_secs(1);

/// `service` value of the event bridge, the loop that turns task events
/// into sync notifications.
pub const EVENT_BRIDGE: &str = "event_bridge";

/// `service` value of the notification persistence.
pub const NOTIFICATION_PERSISTENCE: &str = "notification_persistence";

/// `service` value of the relay that passes language changes to the tray.
pub const TRAY_LANGUAGE_RELAY: &str = "tray_language_relay";

/// Runs a resident task under panic supervision. `run` builds one run of
/// the task. A run that panics is reported as a structured `error!` and
/// the task is started again after a short delay; a run that returns on
/// its own ends the task, because its input channel was closed.
pub fn spawn_supervised<F, Fut>(service: &'static str, run: F)
where
    // `run` is called inside the caught future, so the supervisor holds a
    // reference to it across an await; `Sync` makes that reference `Send`
    // for `tokio::spawn`.
    F: Fn() -> Fut + Send + Sync + 'static,
    Fut: Future<Output = ()> + Send + 'static,
{
    tokio::spawn(supervise(service, run, RESTART_DELAY));
}

async fn supervise<F, Fut>(service: &'static str, run: F, restart_delay: Duration)
where
    F: Fn() -> Fut,
    Fut: Future<Output = ()>,
{
    let mut attempt = 1;
    loop {
        // `run()` is called inside the caught future, so a task that
        // already panics while it is being built is supervised as well.
        let panic = match AssertUnwindSafe(async { run().await }).catch_unwind().await {
            Ok(()) => return,
            Err(payload) => panic_text(payload.as_ref()),
        };
        tracing::error!(
            service = %service,
            panic = %repoharbor_core::utils::redact_credentials(&panic),
            attempt = attempt,
            restart_after_ms = restart_delay.as_millis() as u64,
            "supervision: resident task panicked"
        );
        tokio::time::sleep(restart_delay).await;
        attempt += 1;
    }
}

/// The message of a panic payload. The standard panic macros produce a
/// `&str` or a `String`; anything else has no readable text.
fn panic_text(payload: &(dyn std::any::Any + Send)) -> String {
    if let Some(text) = payload.downcast_ref::<String>() {
        text.clone()
    } else if let Some(text) = payload.downcast_ref::<&str>() {
        (*text).to_string()
    } else {
        "unknown panic payload".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::Ready;
    use std::io;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    /// Collects what the supervisor logs while a test runs.
    #[derive(Clone, Default)]
    struct LogBuffer(Arc<Mutex<Vec<u8>>>);

    impl io::Write for LogBuffer {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl LogBuffer {
        fn text(&self) -> String {
            String::from_utf8_lossy(&self.0.lock().unwrap()).into_owned()
        }
    }

    /// Runs `future` on a fresh runtime with every `error!` of the thread
    /// captured, so a test can read the log the supervision wrote.
    fn run_capturing_errors<F: Future>(future: F) -> (String, F::Output) {
        let buffer = LogBuffer::default();
        let subscriber = tracing_subscriber::fmt()
            .with_ansi(false)
            .with_max_level(tracing::Level::ERROR)
            .with_writer({
                let buffer = buffer.clone();
                move || buffer.clone()
            })
            .finish();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        let output = tracing::subscriber::with_default(subscriber, || runtime.block_on(future));
        (buffer.text(), output)
    }

    /// A task that panics on its first `failures` runs and then returns.
    fn failing_task(failures: usize, runs: Arc<AtomicUsize>) -> impl Fn() -> Ready<()> {
        move || {
            if runs.fetch_add(1, Ordering::SeqCst) < failures {
                panic!("injected resident task panic");
            }
            std::future::ready(())
        }
    }

    #[test]
    fn test_supervision_logs_the_panic_and_starts_the_task_again() {
        let runs = Arc::new(AtomicUsize::new(0));

        let (log, ()) = run_capturing_errors(supervise(
            "event_bridge",
            failing_task(1, Arc::clone(&runs)),
            Duration::from_millis(10),
        ));

        assert_eq!(
            runs.load(Ordering::SeqCst),
            2,
            "a resident task must be started again after it panicked"
        );
        assert!(log.contains("ERROR"), "log: {log}");
        assert!(
            log.contains("supervision: resident task panicked"),
            "log: {log}"
        );
        assert!(
            log.contains("service=event_bridge"),
            "the log must name the task that panicked, log: {log}"
        );
        assert!(
            log.contains("panic=injected resident task panic"),
            "log: {log}"
        );
        assert!(log.contains("attempt=1"), "log: {log}");
        assert!(log.contains("restart_after_ms=10"), "log: {log}");
    }

    #[test]
    fn test_supervision_reports_every_attempt() {
        let runs = Arc::new(AtomicUsize::new(0));

        let (log, ()) = run_capturing_errors(supervise(
            NOTIFICATION_PERSISTENCE,
            failing_task(2, Arc::clone(&runs)),
            Duration::from_millis(10),
        ));

        assert_eq!(runs.load(Ordering::SeqCst), 3);
        assert_eq!(
            log.matches("supervision: resident task panicked").count(),
            2,
            "log: {log}"
        );
        assert!(log.contains("attempt=1"), "log: {log}");
        assert!(log.contains("attempt=2"), "log: {log}");
        assert!(
            log.contains("service=notification_persistence"),
            "log: {log}"
        );
    }

    #[test]
    fn test_supervision_ends_when_the_task_returns() {
        let runs = Arc::new(AtomicUsize::new(0));

        let (log, ()) = run_capturing_errors(supervise(
            TRAY_LANGUAGE_RELAY,
            failing_task(0, Arc::clone(&runs)),
            Duration::from_millis(10),
        ));

        assert_eq!(
            runs.load(Ordering::SeqCst),
            1,
            "a task that returned on its own must not be started again"
        );
        assert!(log.is_empty(), "log: {log}");
    }

    #[test]
    fn test_supervision_redacts_credentials_in_the_panic_message() {
        let runs = Arc::new(AtomicUsize::new(0));
        let runs_in_task = Arc::clone(&runs);

        // The task panics once and then returns. A task that panicked on
        // every run would be started again forever and the test never end.
        let (log, ()) = run_capturing_errors(supervise(
            "event_bridge",
            move || {
                let runs = Arc::clone(&runs_in_task);
                async move {
                    if runs.fetch_add(1, Ordering::SeqCst) == 0 {
                        panic!("clone failed for https://user:secret-token@github.com/a/b.git");
                    }
                }
            },
            Duration::from_millis(10),
        ));

        assert!(!log.contains("secret-token"), "log: {log}");
        assert!(log.contains("https://***@github.com"), "log: {log}");
    }

    #[test]
    fn test_spawn_supervised_runs_the_task_until_it_returns() {
        let finished = Arc::new(AtomicUsize::new(0));
        let finished_in_task = Arc::clone(&finished);
        let finished_in_wait = Arc::clone(&finished);

        let (log, waited) = run_capturing_errors(async move {
            spawn_supervised(EVENT_BRIDGE, move || {
                let finished = Arc::clone(&finished_in_task);
                async move {
                    finished.fetch_add(1, Ordering::SeqCst);
                }
            });
            tokio::time::timeout(Duration::from_secs(2), async move {
                while finished_in_wait.load(Ordering::SeqCst) == 0 {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
        });

        assert!(waited.is_ok(), "the spawned task must run on the runtime");
        assert_eq!(finished.load(Ordering::SeqCst), 1);
        assert!(log.is_empty(), "log: {log}");
    }
}
