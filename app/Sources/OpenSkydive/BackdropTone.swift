// How bright the desktop is behind a panel, so the small words on its dark glass can switch ink. Over a white or light
// desktop the bar's glass turns light grey (about #C6 over white), where white text measures about 1.7:1; dark ink
// there reads at 10:1 or more. The words change colour only: no fill or band goes behind them (founder 2026-12-27).
// One small screenshot of the area behind the panel, without OpenSkydive's own windows, every `period` seconds while a
// task row or the run's capsule shows; none while they are hidden, and none without Screen Recording.
import AppKit
import ScreenCaptureKit
import SwiftUI

@MainActor
final class BackdropTone: ObservableObject {
    /// The desktop behind the panel is light: the words on its glass take dark ink.
    @Published private(set) var light = false
    private weak var window: NSWindow?
    private var timer: Timer?
    private var busy = false

    private var shown: NSObjectProtocol?

    init(watching window: NSWindow? = nil) { if let window { watch(window) } }

    /// Samples as soon as the panel shows, so a bar reopened over a light desktop never flashes white words first;
    /// the last tone is kept while it is hidden.
    func watch(_ window: NSWindow) {
        self.window = window
        if let shown { NotificationCenter.default.removeObserver(shown) }
        shown = NotificationCenter.default.addObserver(forName: NSWindow.didChangeOcclusionStateNotification, object: window, queue: .main) { [weak self] _ in
            Task { @MainActor in if self?.timer != nil, window.occlusionState.contains(.visible) { self?.sample() } }
        }
    }

    /// Samples while `on`; stops sampling when off.
    func run(_ on: Bool, period: TimeInterval = 1.5) {
        guard on != (timer != nil) else { return }
        timer?.invalidate(); timer = nil
        guard on else { return }
        sample()
        timer = Timer.scheduledTimer(withTimeInterval: period, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.sample() }
        }
    }

    /// The ink a word takes: dark over a light desktop, white over a dark one.
    func ink(_ alpha: Double = 1) -> Color { light ? Color(white: 0.08, opacity: alpha) : Color.white.opacity(alpha) }
}

extension View {
    /// Applies dark ink only over a light desktop; leaves dark-desktop views completely untouched.
    @ViewBuilder func lightInk(_ tone: BackdropTone, alpha: Double = 1) -> some View {
        if tone.light { self.foregroundStyle(tone.ink(alpha)) } else { self }
    }
}

extension BackdropTone {

    /// Light above 0.40 mean luminance, dark again below 0.28, so a desktop near the middle does not flicker.
    nonisolated static func next(light: Bool, luminance l: Double) -> Bool { light ? l > 0.28 : l > 0.40 }

    private func sample() {
        guard !busy, let w = window, w.isVisible, CGPreflightScreenCaptureAccess(), let screen = w.screen else { return }
        busy = true
        let f = w.frame, s = screen.frame
        let rect = CGRect(x: f.minX - s.minX, y: s.maxY - f.maxY, width: f.width, height: f.height) // display points, top left
        let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
        Task { [weak self] in
            let l = await Self.luminance(display: id, rect: rect)
            guard let self else { return }
            self.busy = false
            if let l { let next = Self.next(light: self.light, luminance: l); if next != self.light { self.light = next } }
        }
    }

    nonisolated private static func luminance(display: CGDirectDisplayID?, rect: CGRect) async -> Double? {
        guard let content = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true),
              let d = content.displays.first(where: { $0.displayID == display }) ?? content.displays.first else { return nil }
        let own = content.applications.filter { $0.processID == getpid() }
        let cfg = SCStreamConfiguration()
        cfg.sourceRect = rect
        // In the rect's own shape: a fixed 32 x 8 came back with black bars beside a rect of another shape, which read
        // the run capsule's 400 x 160 over a white desktop as 0.66 and over a light colourful one as 0.40 (0.60 at full
        // size), so its words stayed white on light glass; 32 x 13 read 1.00 and 0.60 (test Mac, 2026-12-30).
        cfg.width = 32; cfg.height = max(2, Int((32 * rect.height / max(rect.width, 1)).rounded()))
        cfg.showsCursor = false
        let filter = SCContentFilter(display: d, excludingApplications: own, exceptingWindows: [])
        guard let img = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg) else { return nil }
        return meanLuminance(img)
    }

    /// Mean WCAG relative luminance of an image's pixels.
    nonisolated static func meanLuminance(_ img: CGImage) -> Double? {
        let w = img.width, h = img.height
        var px = [UInt8](repeating: 0, count: w * h * 4)
        guard let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
        func lin(_ c: UInt8) -> Double { let v = Double(c) / 255; return v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
        var sum = 0.0
        for i in stride(from: 0, to: px.count, by: 4) { sum += 0.2126 * lin(px[i]) + 0.7152 * lin(px[i + 1]) + 0.0722 * lin(px[i + 2]) }
        return w * h > 0 ? sum / Double(w * h) : nil
    }
}
