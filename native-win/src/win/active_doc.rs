//! A document window its app is not working in. Some apps keep several top-level document windows
//! on one GUI thread (Word: every document); posted keys, text and clicks then follow the thread's
//! active document, whatever window they are sent to (PR #325, ROG 2026-12-28: typing for the
//! document behind went into the one in front). Input to such a window is refused before anything
//! is sent; a voice task brings the window itself to the front first (src/agent/stage.js), after
//! which it is the active one and passes.

use super::geom;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetGUIThreadInfo, GetWindow, GetWindowThreadProcessId, GA_ROOT, GUITHREADINFO, GW_OWNER,
};

/// UWP frames of different apps share ApplicationFrameHost's thread and class: never documents of one app.
const SHARED_HOSTS: &[&str] = &["ApplicationFrameWindow"];

/// The rule on plain facts: `active` is another top-level window of the target's thread, of the
/// same class (a sibling document, not a dialog or popup of the target, which is owned by it).
pub fn is_sibling_doc(target_class: &str, active_class: &str, same_window: bool, same_thread: bool, owned_by_target: bool) -> bool {
    !same_window && same_thread && !owned_by_target && target_class == active_class && !SHARED_HOSTS.contains(&target_class)
}

fn thread(h: HWND) -> u32 {
    unsafe { GetWindowThreadProcessId(h, None) }
}

/// The thread's active top-level window: its active window, else the root of its focus.
fn active_of(tid: u32) -> Option<HWND> {
    let mut g = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
    unsafe { GetGUIThreadInfo(tid, &mut g) }.ok()?;
    let h = if !g.hwndActive.0.is_null() { g.hwndActive } else { g.hwndFocus };
    if h.0.is_null() {
        return None;
    }
    let root = unsafe { GetAncestor(h, GA_ROOT) };
    (!root.0.is_null()).then_some(root)
}

/// The sibling document the target's app is working in instead of `target`, if there is one.
pub fn other_active(target: HWND) -> Option<HWND> {
    let tid = thread(target);
    let active = active_of(tid)?;
    let owner = unsafe { GetWindow(active, GW_OWNER) }.unwrap_or_default();
    is_sibling_doc(&geom::class_name(target), &geom::class_name(active), active == target, thread(active) == tid, owner == target)
        .then_some(active)
}

/// The refusal sent back for input to `target` while `active` is the app's working document.
pub fn refusal(target: HWND, active: HWND, image: &str) -> String {
    format!(
        "\"{}\" is not the document {image} is working in (\"{}\" is): keys, text and clicks for it would land in that one. \
         Making it the working document means bringing it to the front, which this task does not do; nothing was sent.",
        geom::title(target),
        geom::title(active)
    )
}

#[cfg(test)]
mod tests {
    use super::is_sibling_doc;

    #[test]
    fn rule() {
        // Two Word documents on one thread, the other one active: refused.
        assert!(is_sibling_doc("OpusApp", "OpusApp", false, true, false));
        // The target is the active one, or the only one: input goes ahead.
        assert!(!is_sibling_doc("OpusApp", "OpusApp", true, true, false));
        // A dialog or popup of the target (Find, Save As) is active: not another document.
        assert!(!is_sibling_doc("OpusApp", "#32770", false, true, false));
        assert!(!is_sibling_doc("Notepad", "Notepad", false, true, true));
        // Windows on other threads (Explorer folder windows, separate processes) take their own input.
        assert!(!is_sibling_doc("CabinetWClass", "CabinetWClass", false, false, false));
        // UWP frames of different apps share one host thread and class.
        assert!(!is_sibling_doc("ApplicationFrameWindow", "ApplicationFrameWindow", false, true, false));
    }
}
