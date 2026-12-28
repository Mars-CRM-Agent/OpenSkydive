//! Filter for on-screen standard windows reported by the `windows` op (`[Screen: ...]`).
//! Mirrors `native/Sources/OSDNative/WindowList.swift` (width > 200, height > 150, no desktop chrome).

const MIN_WIDTH: i32 = 200;
const MIN_HEIGHT: i32 = 150;

/// Desktop and taskbar shell classes excluded from the planner's `[Screen: ...]` list.
pub fn is_desktop_class(class: &str) -> bool {
    matches!(
        class,
        "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
    )
}

/// Whether a visible, non-minimized top-level app window belongs in the `windows` reply.
pub fn include_window(class: &str, width: i32, height: i32, app: &str) -> bool {
    !app.is_empty() && width > MIN_WIDTH && height > MIN_HEIGHT && !is_desktop_class(class)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn includes_real_app_windows() {
        assert!(include_window("Chrome_WidgetWin_1", 1280, 720, "msedge.exe"));
        assert!(include_window("WeChatMainWndForPC", 900, 640, "wechatappex.exe"));
    }

    #[test]
    fn excludes_desktop_small_and_nameless_windows() {
        assert!(!include_window("Progman", 1920, 1080, "explorer.exe"));
        assert!(!include_window("WorkerW", 1920, 1080, "explorer.exe"));
        assert!(!include_window("Shell_TrayWnd", 1920, 48, "explorer.exe"));
        assert!(!include_window("Chrome_WidgetWin_1", 200, 600, "msedge.exe"));
        assert!(!include_window("Chrome_WidgetWin_1", 800, 150, "msedge.exe"));
        assert!(!include_window("Chrome_WidgetWin_1", 800, 600, ""));
    }
}
