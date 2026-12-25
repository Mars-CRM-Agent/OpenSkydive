// Moving a SwiftUI-hosted panel by a mouse drag (issue #147): the command bar (HUDPanel) and the result card
// (OutputFloat's panel) pass their mouse events through here.
import AppKit

/// isMovableByWindowBackground alone never moves a panel whose content is SwiftUI: the hosting view does not let a
/// press move the window. So a press that travels a few points becomes a window drag here. A press on a view of a
/// kept class (text being edited or selected, a scroll view) is left to it, and nothing moves while the panel's
/// isMovableByWindowBackground is false (a locked bar).
struct WindowDragPress {
    let keep: [AnyClass]
    private var press: NSEvent?
    private var dragging = false

    init(keep: [AnyClass]) { self.keep = keep }

    /// The event the content should get: nil while a window drag runs. The press already reached the content, so
    /// the button that ends a drag reaches it far outside the window: a button the drag started on lets go without
    /// acting (the card's text would otherwise open its transcript).
    mutating func filter(_ event: NSEvent, in window: NSWindow) -> NSEvent? {
        switch event.type {
        case .leftMouseDown:
            dragging = false
            press = window.isMovableByWindowBackground && !kept(event, in: window) ? event : nil
        case .leftMouseDragged:
            if dragging { return nil }
            guard let down = press, window.isMovableByWindowBackground else { return event }
            let a = down.locationInWindow, b = event.locationInWindow
            guard hypot(b.x - a.x, b.y - a.y) >= 3 else { return event }
            press = nil
            dragging = true
            window.performDrag(with: event)
            return nil
        case .leftMouseUp:
            press = nil
            guard dragging else { return event }
            dragging = false
            return NSEvent.mouseEvent(with: .leftMouseUp, location: NSPoint(x: -10_000, y: -10_000),
                                      modifierFlags: event.modifierFlags, timestamp: event.timestamp,
                                      windowNumber: event.windowNumber, context: nil, eventNumber: event.eventNumber,
                                      clickCount: event.clickCount, pressure: 0) ?? event
        default:
            break
        }
        return event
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
