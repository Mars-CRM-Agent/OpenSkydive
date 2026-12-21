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

    /// `--snapshot-every <seconds> [--snapshot-count <n>]`: the visible windows again every so often (60 times by
    /// default), as `<surface>-f<k>-<n>.png`: a frame sequence for a recording while the screen is locked.
    @MainActor static func repeating(_ arguments: [String], surface: String, to dir: String) {
        let option = { (name: String) -> String? in arguments.firstIndex(of: name).flatMap { $0 + 1 < arguments.count ? arguments[$0 + 1] : nil } }
        guard let every = option("--snapshot-every").flatMap(Double.init), every > 0 else { return }
        for k in 0..<(option("--snapshot-count").flatMap(Int.init) ?? 60) {
            DispatchQueue.main.asyncAfter(deadline: .now() + every * Double(k + 1)) {
                let windows = NSApp.windows.filter { $0.isVisible && !(String(describing: type(of: $0)).contains("StatusBar")) }
                write(windows, surface: String(format: "%@-f%04d", surface, k), to: dir)
            }
        }
    }
}
