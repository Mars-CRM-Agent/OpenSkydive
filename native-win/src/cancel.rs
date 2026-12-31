//! Per-connection request cancellation. The reader can wake a gesture while all
//! workers are occupied. A new connection may reuse the same numeric ids.
use serde_json::Value;
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::Duration;

#[derive(Default)]
pub struct Flag {
    stopped: Mutex<bool>,
    changed: Condvar,
}

impl Flag {
    fn stop(&self) {
        *self.stopped.lock().unwrap_or_else(|e| e.into_inner()) = true;
        self.changed.notify_all();
    }

    fn wait(&self, ms: u64) -> bool {
        let stopped = self.stopped.lock().unwrap_or_else(|e| e.into_inner());
        if *stopped || ms == 0 {
            return *stopped;
        }
        let (done, _) = self
            .changed
            .wait_timeout_while(stopped, Duration::from_millis(ms), |s| !*s)
            .unwrap_or_else(|e| e.into_inner());
        *done
    }
}

#[derive(Default)]
pub struct Requests(HashMap<u64, Weak<Flag>>);

impl Requests {
    /// None consumes a notification on this pipe. Ordinary requests use no flag.
    pub fn register(&mut self, line: &str) -> Option<Option<Arc<Flag>>> {
        if !line.contains("\"cancellable\"") && !line.contains("\"cancel_id\"") {
            return Some(None);
        }
        let Ok(req) = serde_json::from_str::<Value>(line) else {
            return Some(None);
        };
        if req["op"] == "cancel" {
            if let Some(flag) = req["cancel_id"]
                .as_u64()
                .and_then(|id| self.0.get(&id))
                .and_then(Weak::upgrade)
            {
                flag.stop();
            }
            return None;
        }
        let Some(id) = req["id"].as_u64().filter(|_| req["cancellable"] == true) else {
            return Some(None);
        };
        self.0.retain(|_, f| f.strong_count() != 0);
        let flag = Arc::new(Flag::default());
        self.0.insert(id, Arc::downgrade(&flag));
        Some(Some(flag))
    }

    pub fn disconnect(&self) {
        for flag in self.0.values().filter_map(Weak::upgrade) {
            flag.stop();
        }
    }
}

thread_local! {
    static CURRENT: RefCell<Option<Arc<Flag>>> = const { RefCell::new(None) };
}

pub fn within<T>(flag: Option<Arc<Flag>>, f: impl FnOnce() -> T) -> T {
    struct Reset(Option<Arc<Flag>>);
    impl Drop for Reset {
        fn drop(&mut self) {
            CURRENT.set(self.0.take());
        }
    }
    let _reset = Reset(CURRENT.replace(flag));
    f()
}

pub fn check() -> Result<(), String> {
    wait(0)
}

/// Interruptible hold. The caller must always release a button already down.
pub fn wait(ms: u64) -> Result<(), String> {
    CURRENT.with_borrow(|flag| match flag {
        Some(f) if f.wait(ms) => Err("stopped".into()),
        None if ms > 0 => {
            std::thread::sleep(Duration::from_millis(ms));
            Ok(())
        }
        _ => Ok(()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const REQUEST: &str = r#"{"id":7,"op":"click","cancellable":true}"#;
    const STOP: &str = r#"{"op":"cancel","cancel_id":7}"#;

    #[test]
    fn a_queued_click_is_cancelled_only_on_its_pipe() {
        let mut a = Requests::default();
        let mut b = Requests::default();
        let first = a.register(REQUEST).unwrap();
        let second = b.register(REQUEST).unwrap();
        assert!(a.register(STOP).is_none());
        assert!(within(first, check).is_err());
        assert!(within(second, check).is_ok());
        assert!(within(a.register(REQUEST).unwrap(), check).is_ok());
        assert!(check().is_ok());
    }

    #[test]
    fn stop_wakes_a_hold_and_releases_the_button_before_more_clicks() {
        let mut requests = Requests::default();
        let flag = requests.register(REQUEST).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            within(flag, || {
                let mut events = vec![];
                let _ = clicks(2, 5000, |i, down| {
                    events.push((i, down));
                    if down {
                        tx.send(()).unwrap();
                    }
                    Ok(())
                });
                events
            })
        });
        rx.recv_timeout(Duration::from_secs(2)).unwrap();
        requests.register(STOP);
        assert_eq!(worker.join().unwrap(), [(0, true), (0, false)]);
    }

    #[test]
    fn a_disconnected_client_cannot_leave_pending_clicks() {
        let mut r = Requests::default();
        let flag = r.register(REQUEST).unwrap();
        r.disconnect();
        let mut sends = 0;
        let result = within(flag, || {
            clicks(1, 0, |_, _| {
                sends += 1;
                Ok(())
            })
        });
        assert!(result.is_err());
        assert_eq!(sends, 0);
    }
}

/// Common to posted messages and SendInput, keeping cleanup out of the abort path.
pub fn clicks(count: u32, hold_ms: u32, mut send: impl FnMut(u32, bool) -> Result<(), String>) -> Result<(), String> {
    for i in 0..count.max(1) {
        check()?;
        send(i, true)?;
        let held = wait(if i == 0 { hold_ms as u64 } else { 0 });
        send(i, false)?;
        held?;
    }
    Ok(())
}
