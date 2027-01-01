//! Modifiers held for posted input, and waiting until the target has taken what was posted.
//! A posted key-down never changes GetKeyState, so Ctrl, Shift and Alt are set in the target
//! thread's key state around the messages. The target reads that state when it handles a message,
//! not when it is posted: a fixed 120 ms hold let a busy Notepad read Ctrl+N after the release and
//! type "n" into the document. So the state is held until the target has taken the messages.

use super::keyname::Mod;
use std::cell::Cell;
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyboardState, SetKeyboardState};
use windows::Win32::UI::WindowsAndMessaging::*;

/// How long a busy window may take to answer before anything is pressed.
const READY: Duration = Duration::from_secs(3);
/// How long the modifiers stay held for a window that got busy after the press.
const TAKEN: Duration = Duration::from_secs(10);
/// Held on after the messages were taken: an app may act on them from a message or thread of its own.
const AFTER: Duration = Duration::from_millis(120);

thread_local! {
    static POSTED: Cell<u32> = const { Cell::new(0) };
}

pub fn post(h: HWND, m: u32, w: usize, l: isize) -> Result<(), String> {
    unsafe { PostMessageW(Some(h), m, WPARAM(w), LPARAM(l)) }.map_err(|e| format!("PostMessage: {e}"))?;
    POSTED.set(POSTED.get().wrapping_add(1));
    Ok(())
}

/// Messages this thread has posted so far; the difference of two readings goes to `taken`.
pub fn posted() -> u32 {
    POSTED.get()
}

/// Waits until the target's thread has taken `n` messages posted to it, false when it has not
/// within `limit`. A sent message is handled only when that thread asks for its next message, and
/// the thread then takes one posted message before it can handle the next sent one: n + 2 answers
/// mean that n messages are out of the queue and the last of them has been handled.
pub fn taken(h: HWND, n: u32, limit: Duration) -> bool {
    let end = Instant::now() + limit;
    (0..n.saturating_add(2)).all(|_| {
        let left = end.saturating_duration_since(Instant::now()).as_millis() as u32;
        let mut r = 0usize;
        left > 0 && unsafe { SendMessageTimeoutW(h, WM_NULL, WPARAM(0), LPARAM(0), SMTO_NORMAL, left, Some(&mut r)) }.0 != 0
    })
}

/// Runs `f`, which posts to `target`, with `mods` down in the target thread's key state, and
/// restores that state once the target has taken the messages. A target that does not answer
/// beforehand gets nothing.
pub fn with_mods<T>(target: HWND, mods: &[Mod], f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    if mods.is_empty() {
        return f();
    }
    if !taken(target, 0, READY) {
        return Err(format!("refused: the window is busy and did not answer within {} s, so nothing was pressed", READY.as_secs()));
    }
    unsafe {
        let me = GetCurrentThreadId();
        let tid = GetWindowThreadProcessId(target, None);
        AttachThreadInput(me, tid, true).ok().map_err(|_| "needs-focus: cannot share the target's key state".to_string())?;
        let mut saved = [0u8; 256];
        let _ = GetKeyboardState(&mut saved);
        let mut st = saved;
        for m in mods {
            st[m.vk() as usize] |= 0x80;
            let side = match m { Mod::Ctrl => 0xA2, Mod::Shift => 0xA0, Mod::Alt => 0xA4, Mod::Win => 0x5B };
            st[side] |= 0x80;
        }
        let _ = SetKeyboardState(&st);
        let before = posted();
        let r = f();
        // A window the input closed answers no more and has nothing left to take.
        let took = taken(target, posted().wrapping_sub(before), TAKEN) || !IsWindow(Some(target)).as_bool();
        sleep(AFTER);
        let _ = SetKeyboardState(&saved);
        let _ = AttachThreadInput(me, tid, false);
        let r = r?;
        if !took {
            return Err(format!("the window stopped answering and had not taken the input after {} s; look at it before pressing again", TAKEN.as_secs()));
        }
        Ok(r)
    }
}

#[cfg(test)]
#[path = "hold_test.rs"]
mod tests;
