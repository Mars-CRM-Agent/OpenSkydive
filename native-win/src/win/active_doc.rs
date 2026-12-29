//! A document window its app is not working in. Some apps keep several top-level document windows
//! on one GUI thread (Word: every document); posted keys, text and clicks then follow the thread's
//! active document, whatever window they are sent to (PR #325, Windows test machine 2026-12-28:
//! typing for the document behind went into the one in front). Input to such a window first makes
//! it the working one (switch_to); it is refused only when that does not take.

use super::geom;
use std::thread::sleep;
use std::time::Duration;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::SetActiveWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetGUIThreadInfo, GetWindow, GetWindowThreadProcessId, SendMessageTimeoutW, GA_ROOT, GUITHREADINFO,
    GW_OWNER, SMTO_ABORTIFHUNG, WM_ACTIVATE, WM_NULL, SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
};

/// UWP frames of different apps share ApplicationFrameHost's thread and class: never documents of one app.
const SHARED_HOSTS: &[&str] = &["ApplicationFrameWindow"];

/// The rule on plain facts: `doc`, the window the app works in (its active window, or the window
/// that owns that one: a dialog, add-in panel or popup belongs to its document), is another
/// top-level window of the target's thread of the same class: a sibling document.
pub fn is_sibling_doc(target_class: &str, doc_class: &str, same_window: bool, same_thread: bool) -> bool {
    !same_window && same_thread && target_class == doc_class && !SHARED_HOSTS.contains(&target_class)
}

/// The top of the owner chain: the document a dialog (Open, Find), add-in panel or popup belongs to.
fn doc_of(h: HWND) -> HWND {
    let mut d = h;
    for _ in 0..8 {
        match unsafe { GetWindow(d, GW_OWNER) } {
            Ok(o) if !o.0.is_null() => d = o,
            _ => break,
        }
    }
    d
}

fn thread(h: HWND) -> u32 {
    unsafe { GetWindowThreadProcessId(h, None) }
}

/// The top-level windows where the thread takes input now: the root of its active window and the
/// root of its focus (keys go to the focus; they can differ while a popup is up).
fn working_of(tid: u32) -> Vec<HWND> {
    let mut g = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
    if unsafe { GetGUIThreadInfo(tid, &mut g) }.is_err() {
        return Vec::new();
    }
    [g.hwndActive, g.hwndFocus]
        .into_iter()
        .filter(|h| !h.0.is_null())
        .map(|h| unsafe { GetAncestor(h, GA_ROOT) })
        .filter(|h| !h.0.is_null())
        .collect()
}

/// The document the thread last worked in, when it has no active window now (its app is behind another one): its
/// window of the target's class nearest the front, since switching documents raises the one switched to. Word behind
/// Notepad took text for that document and dropped text sent to the other one without a trace, 6 of 6 (Windows test
/// machine, 2026-12-30): with no active window to compare, no refusal had fired.
fn last_worked(tid: u32, class: &str) -> Option<HWND> {
    geom::top_windows().into_iter().find(|&h| thread(h) == tid && geom::is_app_window(h) && geom::class_name(h) == class)
}

/// The sibling document the target's app is working in instead of `target`, if there is one.
pub fn other_active(target: HWND) -> Option<HWND> {
    let (tid, class) = (thread(target), geom::class_name(target));
    let mut working = working_of(tid);
    if working.is_empty() {
        working.extend(last_worked(tid, &class));
    }
    working
        .into_iter()
        .map(doc_of)
        .find(|&doc| is_sibling_doc(&class, &geom::class_name(doc), doc == target, thread(doc) == tid))
}

/// Makes `target` the document its app works in, with the app in front: its thread's active window, set from inside the
/// app's input queue. The front stays with the app (it moves to `target`). The app's own next-window key, posted, never
/// did it: Word switched for Ctrl+F6 0 of 6 times in front and 0 of 20 behind another app (Ctrl held 120 ms, until
/// handled, or 1 s); this switched 6 of 6 (Windows test machine, 2026-12-30). True once `target` is the working one.
pub fn switch_to(target: HWND) -> bool {
    switch(target);
    worked_in(target)
}

/// The same with the app behind another one, where SetActiveWindow would bring it forward: `target` is told it was
/// activated and then deactivated (WM_ACTIVATE), which Word takes as its working document without any window changing
/// the foreground (sampled every millisecond: never; text bound to it then landed 3 of 3), and `active` goes right
/// below `target` in z-order, so last_worked agrees. Nothing above the app's windows moves. True once it took.
pub fn switch_behind(target: HWND, active: HWND) -> bool {
    for on in [1usize, 0] {
        let mut r = 0usize;
        unsafe {
            let _ = SendMessageTimeoutW(target, WM_ACTIVATE, WPARAM(on), LPARAM(0), SMTO_ABORTIFHUNG, 1000, Some(&mut r));
        }
    }
    unsafe {
        let _ = SetWindowPos(active, Some(target), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
    worked_in(target)
}

/// Waits until `target`'s thread has handled what the switch sent it, before any input is posted.
pub fn settle(target: HWND) {
    for _ in 0..2 {
        let mut r = 0usize;
        unsafe {
            let _ = SendMessageTimeoutW(target, WM_NULL, WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, 500, Some(&mut r));
        }
    }
    sleep(Duration::from_millis(50));
}

/// True once `target` is the document its app works in (checked for up to half a second).
pub fn worked_in(target: HWND) -> bool {
    for _ in 0..10 {
        if other_active(target).is_none() {
            return true;
        }
        sleep(Duration::from_millis(50));
    }
    false
}

fn switch(target: HWND) {
    unsafe {
        let (me, tid) = (GetCurrentThreadId(), thread(target));
        if tid == 0 || !AttachThreadInput(me, tid, true).as_bool() {
            return;
        }
        let _ = SetActiveWindow(target);
        let _ = AttachThreadInput(me, tid, false);
    }
}

/// The refusal sent back for input to `target` when `active` stays the app's working document even after
/// switch_to. It names the way on: a run that had picked the document behind kept trying it, every step refused,
/// and ended with neither document written, though the working one took input all along (two Word documents,
/// Windows test machine, 2026-12-29). It names no key: Word ignored its posted next-window key every time.
pub fn refusal(target: HWND, active: HWND, image: &str) -> String {
    let (want, now) = (geom::title(target), geom::title(active));
    format!(
        "\"{want}\" is not the document {image} is working in (\"{now}\" is), and it could not be made the working one: keys, \
         text and clicks for it would land in that one, so nothing was sent. Input works in \"{now}\": click its row in \
         observe's list of windows to work there."
    )
}

#[cfg(test)]
mod tests {
    use super::is_sibling_doc;

    #[test]
    fn rule() {
        // Two Word documents on one thread, the other one (or a dialog or panel it owns) active: refused.
        assert!(is_sibling_doc("OpusApp", "OpusApp", false, true));
        // The target is the working one (itself active, or a dialog it owns): input goes ahead.
        assert!(!is_sibling_doc("OpusApp", "OpusApp", true, true));
        // An unowned window of another kind (a tool window, an add-in's own frame): not a document.
        assert!(!is_sibling_doc("OpusApp", "#32770", false, true));
        // Windows on other threads (Explorer folder windows, separate processes) take their own input.
        assert!(!is_sibling_doc("CabinetWClass", "CabinetWClass", false, false));
        // UWP frames of different apps share one host thread and class.
        assert!(!is_sibling_doc("ApplicationFrameWindow", "ApplicationFrameWindow", false, true));
    }
}
