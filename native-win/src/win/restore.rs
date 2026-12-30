//! Show minimized windows for capture while the user keeps typing.

use super::geom;
use std::time::Duration;
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Gdi::{RedrawWindow, RDW_ALLCHILDREN, RDW_INVALIDATE, RDW_UPDATENOW};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowLongW, SetWindowPos, ShowWindow, GWL_EXSTYLE,
    SET_WINDOW_POS_FLAGS, SHOW_WINDOW_CMD, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER,
    SWP_NOSIZE, SW_SHOWNOACTIVATE, WS_EX_TOPMOST,
};

pub(super) struct Restore {
    command: SHOW_WINDOW_CMD,
    notepad: bool,
    layout: Duration,
}

pub(super) fn plan(image: &str) -> Restore {
    let notepad = image.eq_ignore_ascii_case("notepad.exe");
    Restore {
        command: SW_SHOWNOACTIVATE,
        notepad,
        layout: Duration::from_millis(if notepad { 800 } else { 250 }),
    }
}

fn placement(previous: i64, current: i64, target: i64) -> Option<SET_WINDOW_POS_FLAGS> {
    // A null insert-after handle means HWND_TOP. Never raise above a new foreground.
    (previous != 0 && previous == current && previous != target)
        .then_some(SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER)
}

impl Restore {
    pub(super) fn show(&self, h: HWND, previous: isize) {
        unsafe {
            let _ = ShowWindow(h, self.command);
            if self.notepad {
                // Another window may still cover the document. Insert just behind the
                // foreground without changing either window's always-on-top status.
                let front = GetForegroundWindow();
                if let Some(flags) =
                    placement(previous as i64, geom::hwnd_id(front), geom::hwnd_id(h))
                {
                    let topmost = |w| GetWindowLongW(w, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0;
                    if topmost(front) == topmost(h) {
                        let _ = SetWindowPos(h, Some(front), 0, 0, 0, 0, flags);
                    }
                }
                // A minimized start can leave just the frame painted. Invalidate the
                // editor as well and keep Notepad's longer first-layout allowance.
                let flags = RDW_INVALIDATE | RDW_ALLCHILDREN | RDW_UPDATENOW;
                let _ = RedrawWindow(Some(h), None, None, flags);
            }
        }
        std::thread::sleep(self.layout);
    }

    pub(super) fn give_back(&self, previous: isize, current: isize, target: isize) -> bool {
        // Do not undo a deliberate switch to another app during layout. Notepad may also switch
        // between its own windows on purpose, so there only the restored window itself goes back.
        previous != 0 && current != previous && (current == target || (!self.notepad && super::focus::same_owner(current, target)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notepad_keeps_the_active_window_and_its_own_geometry() {
        let restore = plan("Notepad.exe");
        assert!(restore.notepad);
        assert_eq!(restore.command, SW_SHOWNOACTIVATE);
        assert_eq!(restore.layout, Duration::from_millis(800));
        let flags = placement(1, 1, 2).unwrap();
        assert!(flags.contains(SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER));
        assert!(!restore.give_back(1, 1, 2));
        assert!(restore.give_back(1, 2, 2));
    }

    #[test]
    fn no_raise_or_focus_replay_after_a_switch() {
        assert!(placement(0, 0, 2).is_none());
        assert!(placement(2, 2, 2).is_none());
        assert!(placement(1, 3, 2).is_none());
        assert!(!plan("notepad.exe").give_back(1, 3, 2));
    }

    #[test]
    fn other_windows_keep_the_short_restore_and_focus_guard() {
        for name in ["charmap.exe", "CalculatorApp.exe", "notepad++.exe", ""] {
            let restore = plan(name);
            assert!(!restore.notepad);
            assert_eq!(restore.command, SW_SHOWNOACTIVATE);
            assert_eq!(restore.layout, Duration::from_millis(250));
            assert!(!restore.give_back(1, 3, 2));
            assert!(restore.give_back(1, 2, 2));
        }
    }
}
