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

/// The sibling document the target's app is working in instead of `target`, if there is one.
pub fn other_active(target: HWND) -> Option<HWND> {
    let (tid, class) = (thread(target), geom::class_name(target));
    working_of(tid)
        .into_iter()
        .map(doc_of)
        .find(|&doc| is_sibling_doc(&class, &geom::class_name(doc), doc == target, thread(doc) == tid))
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
