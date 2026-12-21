import CoreGraphics
import Foundation

enum WindowList {
    /// On-screen standard windows, front first, for the planner's initial `[Screen: ...]` line.
    /// Replaces a cold JXA `osascript` spawn (~200 ms) per run with a ~2 ms helper IPC call.
    static func onScreen() -> [[String: String]] {
        let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
            return []
        }
        var out: [[String: String]] = []
        for w in list {
            guard (w[kCGWindowLayer as String] as? Int) == 0,
                  let b = w[kCGWindowBounds as String] as? [String: Any],
                  let width = (b["Width"] as? NSNumber)?.doubleValue,
                  let height = (b["Height"] as? NSNumber)?.doubleValue,
                  width > 200, height > 150 else { continue }
            let app = (w[kCGWindowOwnerName as String] as? String) ?? ""
            let title = (w[kCGWindowName as String] as? String) ?? ""
            out.append(["app": app, "title": title])
        }
        return out
    }
}
