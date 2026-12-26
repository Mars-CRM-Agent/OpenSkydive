import ApplicationServices
import CoreGraphics
import Foundation
import OSDNativeSupport

/// Real frames of one app's windows while Stage Manager keeps them in its strip.
///
/// A window waiting in the strip (an app opened in the background, or one the user switched away
/// from) is listed by the window server at its thumbnail's place and size, a few dozen points
/// wide. Calculator's thumbnail fell under the 50 point floor that drops helper windows, so the
/// app had "no window"; wider ones gave frames and clicks a thumbnail's size. Accessibility keeps
/// reporting the window's own frame, which is what captures and window-targeted input need.
/// Accessibility is asked at most once per app and request, and only when a window is listed small.
struct StageStrip {
    let pid: pid_t
    private var frames: [CGWindowID: CGRect]?

    init(pid: pid_t) { self.pid = pid }

    mutating func realFrame(_ id: CGWindowID, listed: CGRect) -> CGRect {
        guard StripFrame.mayBeThumbnail(listed) else { return listed }
        if frames == nil { frames = Self.axFrames(pid: pid) }
        return StripFrame.real(listed: listed, own: frames?[id])
    }

    /// A window in the strip has no usable picture: every capture route (ScreenCaptureKit, CGWindowListCreateImage,
    /// CGSHWCaptureWindowList with each option) gives its small tilted thumbnail or a blank one, macOS 27.2, 2026-12-26.
    /// Clicks read from a thumbnail land in the wrong place, so the caller gets this error in its place.
    static func noPicture(_ window: WindowInfo) -> NativeError {
        .noPicture("window \(window.id) waits in the Stage Manager strip, where macOS gives only a small tilted thumbnail of it")
    }

    private static func axFrames(pid: pid_t) -> [CGWindowID: CGRect] {
        guard AXIsProcessTrusted() else { return [:] }
        let appEl = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(appEl, 0.25)
        var out: [CGWindowID: CGRect] = [:]
        for win in (AXHelpers.attr(appEl, kAXWindowsAttribute) as? [AXUIElement]) ?? [] {
            if let id = AXHelpers.windowID(of: win), let frame = AXHelpers.frame(win) { out[id] = frame }
        }
        return out
    }
}
