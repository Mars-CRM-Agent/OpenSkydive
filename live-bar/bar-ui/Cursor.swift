import AppKit
import Carbon
import Foundation

final class VirtualCursorController {
    var windows: [CursorOverlayWindow] = []
    var views: [CursorOverlayView] = []
    var animTimer: Timer?
    var hideTimer: Timer?

    var currentCocoaPoint: CGPoint?
    var startCocoaPoint: CGPoint?
    var targetCocoaPoint: CGPoint?
    var moveElapsed: Double = 0
    let moveDuration: Double = 0.20

    var rippleCocoaPoint: CGPoint?
    var rippleElapsed: Double = 1.0
    let rippleDuration: Double = 0.50

    var alpha: CGFloat = 0
    var targetAlpha: CGFloat = 0
    var badgeText: String = ""
    var actionColor: NSColor = NSColor(calibratedRed: 0.14, green: 0.62, blue: 1.0, alpha: 1.0)

    var enabled: Bool = true {
        didSet {
            if !enabled { hideImmediately() }
        }
    }
    private(set) var lastSeq: Int = 0
    var lastTs: Double = 0

    init() {
        rebuildScreens()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleScreensChanged),
            name: NSApplication.didChangeScreenParametersNotification,
            object: nil
        )
    }

    @objc func handleScreensChanged() {
        rebuildScreens()
    }

    func rebuildScreens() {
        for w in windows { w.orderOut(nil) }
        windows.removeAll()
        views.removeAll()
        for screen in NSScreen.screens {
            let win = CursorOverlayWindow(
                contentRect: screen.frame,
                styleMask: [.borderless],
                backing: .buffered,
                defer: false
            )
            win.setFrame(screen.frame, display: true)
            win.isOpaque = false
            win.backgroundColor = .clear
            win.hasShadow = false
            win.ignoresMouseEvents = true
            win.level = .screenSaver
            win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
            let v = CursorOverlayView(frame: NSRect(origin: .zero, size: screen.frame.size))
            win.contentView = v
            win.orderFrontRegardless()
            windows.append(win)
            views.append(v)
        }
    }

    func primaryHeight() -> CGFloat {
        if let primary = NSScreen.screens.first(where: { $0.frame.origin == .zero }) {
            return primary.frame.height
        }
        return NSScreen.screens.first?.frame.height ?? 900
    }

    func cgToCocoa(x: Double, y: Double) -> CGPoint {
        CGPoint(x: x, y: primaryHeight() - y)
    }

    func friendlyAction(_ action: String) -> String {
        switch action.lowercased() {
        case "click": return "点击"
        case "type_text", "type": return "输入"
        case "press_key", "key": return "按键"
        case "open_url": return "打开网址"
        case "open_app": return "打开应用"
        case "activate_app": return "切到前台"
        case "observe": return "查看"
        case "scroll": return "滚动"
        case "wait_for": return "等待"
        case "done": return "完成"
        default: return action
        }
    }

    func colorFor(_ action: String) -> NSColor {
        switch action.lowercased() {
        case "open_url": return NSColor(calibratedRed: 0.12, green: 0.78, blue: 0.52, alpha: 1.0)
        case "type_text", "type", "press_key", "key": return NSColor(calibratedRed: 0.62, green: 0.42, blue: 1.0, alpha: 1.0)
        case "observe": return NSColor(calibratedRed: 0.96, green: 0.68, blue: 0.18, alpha: 1.0)
        case "done": return NSColor(calibratedRed: 0.18, green: 0.80, blue: 0.44, alpha: 1.0)
        case "stopped", "error": return NSColor(calibratedRed: 0.95, green: 0.25, blue: 0.25, alpha: 1.0)
        default: return NSColor(calibratedRed: 0.14, green: 0.62, blue: 1.0, alpha: 1.0)
        }
    }

    func apply(_ c: CursorState) {
        let ts = c.ts ?? 0
        // Accept either monotonically increasing seq OR a fresh seq after agent-service restarts (newer ts).
        let isFreshRestart = c.seq < lastSeq && ts > lastTs
        guard c.seq > lastSeq || isFreshRestart else { return }
        lastSeq = c.seq
        if ts > lastTs { lastTs = ts }
        guard enabled else { return }

        hideTimer?.invalidate()
        hideTimer = nil

        if !c.active {
            if !c.label.isEmpty {
                badgeText = c.app.isEmpty ? "◈ \(c.label)" : "◈ \(c.app) · \(c.label)"
                actionColor = colorFor(c.action)
            }
            hideTimer = Timer.scheduledTimer(withTimeInterval: 3.5, repeats: false) { [weak self] _ in
                self?.targetAlpha = 0
                self?.startAnimLoop()
            }
            renderFrame()
            return
        }

        let target = cgToCocoa(x: c.x, y: c.y)
        startCocoaPoint = currentCocoaPoint ?? CGPoint(x: target.x - 100, y: target.y - 60)
        targetCocoaPoint = target
        moveElapsed = 0
        targetAlpha = 1.0
        alpha = max(alpha, 0.92)
        actionColor = colorFor(c.action)

        let shortApp = c.app.replacingOccurrences(of: "Google ", with: "")
        let actTxt = friendlyAction(c.action)
        if !c.label.isEmpty && !c.label.hasPrefix("element ") && c.label != actTxt {
            badgeText = shortApp.isEmpty ? "◈ \(actTxt) · \(c.label)" : "◈ \(shortApp) · \(c.label)"
        } else {
            badgeText = shortApp.isEmpty ? "◈ \(actTxt)" : "◈ \(shortApp) · \(actTxt)"
        }

        if c.pulse ?? true {
            rippleCocoaPoint = target
            rippleElapsed = 0
        }
        startAnimLoop()
    }

    func hideImmediately() {
        hideTimer?.invalidate()
        hideTimer = nil
        animTimer?.invalidate()
        animTimer = nil
        alpha = 0
        targetAlpha = 0
        for v in views {
            v.cursorAlpha = 0
            v.needsDisplay = true
        }
    }

    func startAnimLoop() {
        guard animTimer == nil else { return }
        animTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            self?.tick()
        }
    }

    func tick() {
        let dt = 1.0 / 60.0
        var active = false

        if let s = startCocoaPoint, let t = targetCocoaPoint, moveElapsed < moveDuration {
            moveElapsed = min(moveDuration, moveElapsed + dt)
            let u = moveElapsed / moveDuration
            let ease = 1.0 - pow(1.0 - u, 3.0)
            currentCocoaPoint = CGPoint(x: s.x + (t.x - s.x) * ease, y: s.y + (t.y - s.y) * ease)
            active = true
        } else if let t = targetCocoaPoint {
            currentCocoaPoint = t
        }

        if rippleElapsed < rippleDuration {
            rippleElapsed = min(rippleDuration, rippleElapsed + dt)
            active = true
        }

        if abs(alpha - targetAlpha) > 0.015 {
            alpha += (targetAlpha - alpha) * 0.14
            active = true
        } else {
            alpha = targetAlpha
        }

        renderFrame()
        if !active {
            animTimer?.invalidate()
            animTimer = nil
        }
    }

    func renderFrame() {
        for (idx, w) in windows.enumerated() {
            let v = views[idx]
            let wf = w.frame
            v.cursorAlpha = alpha
            v.badgeText = badgeText
            v.actionColor = actionColor
            if let cp = currentCocoaPoint {
                v.cursorLocalPoint = NSPoint(x: cp.x - wf.origin.x, y: cp.y - wf.origin.y)
            } else {
                v.cursorLocalPoint = nil
            }
            if let rp = rippleCocoaPoint, rippleElapsed < rippleDuration {
                v.rippleLocalPoint = NSPoint(x: rp.x - wf.origin.x, y: rp.y - wf.origin.y)
                v.rippleProgress = CGFloat(rippleElapsed / rippleDuration)
            } else {
                v.rippleLocalPoint = nil
                v.rippleProgress = 1.0
            }
            v.needsDisplay = true
        }
    }
}
