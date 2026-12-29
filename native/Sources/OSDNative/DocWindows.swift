import ApplicationServices
import Foundation

/// The other document windows of an app (docs/native-executor.md, "Other windows"). `ax` reads the main window
/// only, and a background app ignores cmd+` and may not open its Window menu (MenuGuard), so with two documents
/// open in TextEdit a run could neither see nor reach the one behind: it guessed file paths and ran out of turns
/// (2026-12-27). `ax` lists the app's other titled windows after the main one; a click on one raises it inside
/// the app (AXRaise, then AXMain), which never activates the app or takes the key window from the front app;
/// `ax` with `window` (a title) reads that window without raising it.
enum DocWindows {
    /// The app's standard windows that carry a title, in the app's own order (front first).
    static func all(pid: pid_t) -> [(el: AXUIElement, title: String)] {
        let appEl = AXUIElementCreateApplication(pid)
        let wins = (AXHelpers.attr(appEl, kAXWindowsAttribute) as? [AXUIElement]) ?? []
        return wins.compactMap { w in
            guard AXHelpers.str(w, kAXSubroleAttribute) == "AXStandardWindow" else { return nil }
            let t = AXHelpers.str(w, kAXTitleAttribute).trimmingCharacters(in: .whitespacesAndNewlines)
            if t.isEmpty || AXHelpers.bool(w, kAXMinimizedAttribute) == true { return nil }
            return (w, t)
        }
    }

    /// The window whose title is `title`, or starts with it followed by a space ("steer-sb.txt — Edited").
    static func named(pid: pid_t, title: String) -> AXUIElement? {
        let want = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let wins = all(pid: pid)
        return (wins.first { $0.title == want } ?? wins.first { $0.title.hasPrefix(want + " ") })?.el
    }

    /// Top-level lines for the other windows, each an element of the snapshot.
    static func lines(pid: pid_t, main: AXUIElement, app: String, nextIndex: inout Int, map: inout [Int: AXUIElement]) -> [String] {
        var out: [String] = []
        for w in all(pid: pid) where !CFEqual(w.el, main) {
            let idx = nextIndex; nextIndex += 1
            map[idx] = w.el
            out.append("\(idx) standard window \(w.title), Help: another window of \(app), behind the one above; a click brings it to the front of \(app) without bringing \(app) forward, Secondary Actions: Raise")
        }
        return out
    }

    /// A click on a window element: raise it within its app. nil when `el` is not a window.
    static func raise(_ el: AXUIElement) -> Bool? {
        guard AXHelpers.str(el, kAXRoleAttribute) == (kAXWindowRole as String) else { return nil }
        guard AXUIElementPerformAction(el, kAXRaiseAction as CFString) == .success else { return false }
        _ = AXUIElementSetAttributeValue(el, kAXMainAttribute as CFString, kCFBooleanTrue)
        return true
    }
}
