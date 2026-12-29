// The command bar's window: a borderless, non-activating panel that can take keyboard input without bringing
// OpenSkydive to the front, and that the user drags by any empty part of the bar (HUDController owns it).
import AppKit
import Carbon.HIToolbox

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
    /// A press on an empty part of the bar that travels a few points drags the whole bar (WindowDragPress).
    private var dragPress = WindowDragPress(keep: [NSText.self, NSTextField.self])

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
        // Plain Esc goes straight to onCancel so a focused TextField's field editor cannot consume it;
        // IME composition (marked text) still gets Esc first to dismiss its candidates.
        if event.type == .keyDown,
           event.keyCode == UInt16(kVK_Escape),
           event.modifierFlags.intersection(.deviceIndependentFlagsMask).isEmpty,
           (firstResponder as? NSTextInputClient)?.hasMarkedText() != true,
           let onCancel {
            onCancel()
            return
        }
        if let event = dragPress.filter(event, in: self) { super.sendEvent(event) }
    }
}
