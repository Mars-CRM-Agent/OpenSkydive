// Manual ways out, pressed as a person would, for manual.js on a test Mac: keys and modifier taps are posted at
// the HID event tap (so global hotkeys and the voice key's HID tap see them, and Esc goes to the key window), a
// button is clicked with the real pointer at its accessibility frame, and a menu item is chosen from the app's
// status-bar menu. The process running it needs Accessibility (ssh on the test Macs has it).
//   keys trust | key <code> [cgflags] | mod <code> <cgflags> | click <pid> <help text> | menu <pid> <title prefix> | buttons <pid> | windows
import AppKit
import ApplicationServices

let a = CommandLine.arguments
let src = CGEventSource(stateID: .hidSystemState)
func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap); usleep(30_000) }
func attr<T>(_ e: AXUIElement, _ name: String) -> T? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v as? T : nil
}
func children(_ e: AXUIElement) -> [AXUIElement] { attr(e, kAXChildrenAttribute) ?? [] }
func label(_ e: AXUIElement) -> String {
    [kAXHelpAttribute, kAXDescriptionAttribute, kAXTitleAttribute].compactMap { attr(e, $0) as String? }.filter { !$0.isEmpty }.joined(separator: " | ")
}
/// Every button in the app's windows (floating panels included), depth first.
func buttons(_ pid: pid_t) -> [AXUIElement] {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 1)
    var out: [AXUIElement] = [], stack: [AXUIElement] = attr(app, kAXWindowsAttribute) ?? []
    while let e = stack.popLast() {
        if (attr(e, kAXRoleAttribute) as String?) == kAXButtonRole { out.append(e) }
        stack.append(contentsOf: children(e))
    }
    return out
}
func frame(_ e: AXUIElement) -> CGRect? {
    guard let p: AXValue = attr(e, kAXPositionAttribute), let s: AXValue = attr(e, kAXSizeAttribute) else { return nil }
    var pt = CGPoint.zero, sz = CGSize.zero
    AXValueGetValue(p, .cgPoint, &pt); AXValueGetValue(s, .cgSize, &sz)
    return CGRect(origin: pt, size: sz)
}

switch a.count > 1 ? a[1] : "" {
case "trust": print(AXIsProcessTrusted() ? "trusted" : "untrusted")
case "key":
    let code = CGKeyCode(a[2])!, flags = CGEventFlags(rawValue: UInt64(a.count > 3 ? a[3] : "0")!)
    let d = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true), u = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false)
    d?.flags = flags; u?.flags = flags; post(d); post(u); print("key \(code) flags \(flags.rawValue)")
case "mod": // one modifier pressed and released on its own, under the voice key's hold time
    let code = CGKeyCode(a[2])!, flag = CGEventFlags(rawValue: UInt64(a[3])!)
    let d = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true); d?.type = .flagsChanged; d?.flags = flag
    let u = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false); u?.type = .flagsChanged; u?.flags = []
    post(d); usleep(90_000); post(u); print("mod \(code)")
case "buttons":
    for b in buttons(pid_t(a[2])!) { print(label(b), frame(b).map { "\($0)" } ?? "-") }
case "click":
    let want = a[3]
    let all = buttons(pid_t(a[2])!) // an exact label first ("Stop"), else one that starts with the text
    guard let b = all.first(where: { label($0) == want }) ?? all.first(where: { label($0).hasPrefix(want) }), let f = frame(b) else { print("not found: \(want)"); exit(1) }
    let p = CGPoint(x: f.midX, y: f.midY)
    post(CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left))
    usleep(120_000)
    post(CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: p, mouseButton: .left))
    post(CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: p, mouseButton: .left))
    print("clicked \(label(b)) at \(Int(p.x)),\(Int(p.y))")
case "menu":
    let app = AXUIElementCreateApplication(pid_t(a[2])!)
    // A copy that just opened has no status item for a moment (on a first launch up to several seconds): wait 8 s.
    var found: AXUIElement?
    for _ in 0..<80 where found == nil { if let bar: AXUIElement = attr(app, kAXExtrasMenuBarAttribute) { found = children(bar).first }; if found == nil { usleep(100_000) } }
    guard let item = found else { print("no status item"); exit(1) }
    // The menu is filled when it opens (menuNeedsUpdate): open it once and wait up to 3 s for the item. Opening it
    // again would leave the element found in the first opening dead, and pressing that does nothing.
    AXUIElementPerformAction(item, kAXPressAction as CFString)
    var hit: AXUIElement?
    for _ in 0..<30 where hit == nil {
        usleep(100_000)
        var stack = children(item)
        while let e = stack.popLast(), hit == nil { if (attr(e, kAXTitleAttribute) as String?)?.hasPrefix(a[3]) == true { hit = e } else { stack.append(contentsOf: children(e)) } }
    }
    // Never Esc to close it: with no menu up, Esc would reach the command bar and stop the run itself.
    guard let hit else { for m in children(item) { AXUIElementPerformAction(m, kAXCancelAction as CFString) }; print("no menu item \(a[3])"); exit(1) }
    let chosen = (attr(hit, kAXTitleAttribute) as String?) ?? ""
    AXUIElementPerformAction(hit, kAXPressAction as CFString)
    print("chose \(chosen)")
case "windows": // floating windows of every process, e.g. the system's screen-capture indicator
    for w in CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? [] where (w[kCGWindowLayer as String] as? Int ?? 0) > 0 {
        print(w[kCGWindowOwnerName as String] ?? "?", w[kCGWindowOwnerPID as String] ?? 0, w[kCGWindowLayer as String] ?? 0, w[kCGWindowName as String] ?? "", (w[kCGWindowBounds as String] as? [String: Double]).map { "\(Int($0["Width"] ?? 0))x\(Int($0["Height"] ?? 0))" } ?? "")
    }
default: print("usage: keys trust|key|mod|click|menu|buttons|windows"); exit(2)
}
