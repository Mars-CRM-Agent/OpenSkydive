// The command bar's window: a borderless, non-activating panel that can take keyboard input without bringing
// OpenSkydive to the front, and that the user drags by any empty part of the bar (HUDController owns it).
import AppKit

final class HUDPanel: NSPanel {
    var onCancel: (() -> Void)?
    /// False for scripted opens: ordering a non-activating panel front can make it key, and a key
    /// panel takes typing from the frontmost app.
    var allowsKey = true
    override var canBecomeKey: Bool { allowsKey }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { onCancel?() }
    var onUserClick: (() -> Void)?
    var onNewTask: (() -> Void)?
    /// ⌘= (or ⌘+) and ⌘- scale the bar by one step, ⌘0 back to its design size (0).
    var onScale: ((Int) -> Void)?
    /// The press on the bar that may still turn into a drag of the whole bar.
    private var press: NSEvent?

    /// ⌘N starts a new task instead of continuing the last one.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let key = event.charactersIgnoringModifiers?.lowercased()
        if mods == .command, key == "n", let onNewTask {
            onNewTask()
            return true
        }
        if mods.subtracting(.shift) == .command, let onScale, let steps = ["=": 1, "+": 1, "-": -1, "0": 0][key ?? ""] {
            onScale(steps)
            return true
        }
        return super.performKeyEquivalent(with: event)
    }

    /// A click in the bar is the user asking to type, also when a scripted open left it unable to
    /// take key: without this the click lands but typing still goes to the frontmost app.
    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown, !isKeyWindow {
            allowsKey = true
            makeKey()
            onUserClick?()
        }
        if drag(event) { return }
        super.sendEvent(event)
    }

    /// isMovableByWindowBackground alone never moves this panel: its content is SwiftUI, and the hosting view does
    /// not let a press move the window. So a press that travels a few points becomes a window drag here. A press in
    /// the text field stays text selection, and a locked bar (isMovableByWindowBackground false) stays put.
    private func drag(_ event: NSEvent) -> Bool {
        switch event.type {
        case .leftMouseDown:
            press = isMovableByWindowBackground && !inText(event) ? event : nil
        case .leftMouseDragged:
            guard let down = press, isMovableByWindowBackground else { return false }
            let a = down.locationInWindow, b = event.locationInWindow
            guard hypot(b.x - a.x, b.y - a.y) >= 3 else { return false }
            press = nil
            performDrag(with: event)
            return true
        case .leftMouseUp:
            press = nil
        default:
            break
        }
        return false
    }

    private func inText(_ event: NSEvent) -> Bool {
        guard let content = contentView else { return false }
        var view = content.hitTest(content.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow)
        while let v = view {
            if v is NSText || v is NSTextField { return true }
            view = v.superview
        }
        return false
    }
}
