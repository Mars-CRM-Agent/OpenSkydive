// Scripted checks: `--snapshot-dir <dir>` writes each visible app window as `<dir>/<surface>-<n>.png`, drawn by
// the view itself (cacheDisplay), so it needs no Screen Recording and works while the screen is locked or on
// a headless host. Behind-window glass draws without its backdrop; use a screen capture to check materials.
import AppKit

enum WindowSnapshot {
    static func write(_ windows: [NSWindow], surface: String, to dir: String) {
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        for (n, w) in windows.enumerated() {
            guard let view = w.contentView?.superview ?? w.contentView,
                  let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
            view.cacheDisplay(in: view.bounds, to: rep)
            let path = (dir as NSString).appendingPathComponent("\(surface)-\(n).png")
            try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
        }
    }
}
