// Moving a SwiftUI-hosted panel by a mouse drag (issue #147): the command bar (HUDPanel) and the result card
// (OutputFloat's panel) feed their mouse events here.
import AppKit

/// isMovableByWindowBackground alone never moves a panel whose content is SwiftUI: the hosting view does not let a
/// press move the window. So a press that travels a few points becomes a window drag here. A press on a view of a
/// kept class (text being edited or selected, a scroll view) is left to it, and nothing moves while the panel's
/// isMovableByWindowBackground is false (a locked bar).
struct WindowDragPress {
    let keep: [AnyClass]
    private var press: NSEvent?

    init(keep: [AnyClass]) { self.keep = keep }

    /// True when the event started a window drag and must not reach the content.
    mutating func handle(_ event: NSEvent, in window: NSWindow) -> Bool {
        switch event.type {
        case .leftMouseDown:
            press = window.isMovableByWindowBackground && !kept(event, in: window) ? event : nil
        case .leftMouseDragged:
            guard let down = press, window.isMovableByWindowBackground else { return false }
            let a = down.locationInWindow, b = event.locationInWindow
            guard hypot(b.x - a.x, b.y - a.y) >= 3 else { return false }
            press = nil
            window.performDrag(with: event)
            return true
        case .leftMouseUp:
            press = nil
        default:
            break
        }
        return false
    }

    private func kept(_ event: NSEvent, in window: NSWindow) -> Bool {
        guard let content = window.contentView else { return false }
        var view = content.hitTest(content.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow)
        while let v = view {
            if keep.contains(where: { v.isKind(of: $0) }) { return true }
            view = v.superview
        }
        return false
    }
}
