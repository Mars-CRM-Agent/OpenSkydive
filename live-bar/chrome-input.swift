import AppKit
import ApplicationServices
import Carbon
import CoreGraphics
import Foundation

// Exact-window Chromium input helper for OpenSkydive Live Bar.
// Why this exists:
//   1. OSDNative's type_text writes into Chrome's omnibox via AXValue/AXSelectedText,
//      which does NOT trigger Chrome Omnibox's `user_input_in_progress_` state machine.
//      Pressing Return afterwards is silently ignored by Chrome even when focused!
//      Using real Cmd+L -> Cmd+V -> Return via CGEvent.postToPid(exactPid) handles that case
//      and avoids composing URL characters through the IME.
//   2. When two Chrome processes exist, resolves the
//      exact PID owning the visible layer-0 window to select a target.
//   3. Preserves and restores all NSPasteboard items (text, images, RTF, etc.).
//
// Usage:
//   chrome-input omnibox_go <app_name> <url_or_text>
//   chrome-input key <app_name> <key_name> [hold_ms]
//   chrome-input resolve <app_name>

let args = CommandLine.arguments
guard args.count >= 3 else {
    fputs("usage: chrome-input <omnibox_go|key|resolve> <app_name> [arg] [hold_ms]\n", stderr)
    exit(2)
}

let cmd = args[1]
let appName = args[2]

func matchesApp(owner: String, target: String) -> Bool {
    let o = owner.lowercased()
    let t = target.lowercased()
    if o == t { return true }
    if t.contains("chrome") && o.contains("chrome") { return true }
    if t.contains("edge") && o.contains("edge") { return true }
    if t.contains("brave") && o.contains("brave") { return true }
    if t.contains("arc") && o == "arc" { return true }
    return false
}

func resolveVisiblePid(target: String) -> pid_t? {
    let front = NSWorkspace.shared.frontmostApplication
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var candidates: [pid_t] = []
    for w in list {
        guard let owner = w[kCGWindowOwnerName as String] as? String,
              let layer = w[kCGWindowLayer as String] as? Int, layer == 0,
              let bounds = w[kCGWindowBounds as String] as? [String: Any],
              let h = bounds["Height"] as? Double, h > 100,
              let pidNum = w[kCGWindowOwnerPID as String] as? NSNumber,
              matchesApp(owner: owner, target: target) else { continue }
        let pid = pid_t(pidNum.int32Value)
        if !candidates.contains(pid) { candidates.append(pid) }
    }
    if let f = front, candidates.contains(f.processIdentifier) {
        return f.processIdentifier
    }
    if let first = candidates.first { return first }
    // Fallback: any window (even minimized/off-space)
    let all = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in all {
        guard let owner = w[kCGWindowOwnerName as String] as? String,
              let layer = w[kCGWindowLayer as String] as? Int, layer == 0,
              let bounds = w[kCGWindowBounds as String] as? [String: Any],
              let h = bounds["Height"] as? Double, h > 100,
              let pidNum = w[kCGWindowOwnerPID as String] as? NSNumber,
              matchesApp(owner: owner, target: target) else { continue }
        return pid_t(pidNum.int32Value)
    }
    return nil
}

func keySpec(_ spec: String) -> (CGKeyCode, CGEventFlags)? {
    let parts = spec.split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
    guard let token = parts.last else { return nil }
    var flags: CGEventFlags = []
    for m in parts.dropLast() {
        switch m {
        case "cmd", "command", "super", "meta": flags.insert(.maskCommand)
        case "ctrl", "control": flags.insert(.maskControl)
        case "alt", "opt", "option": flags.insert(.maskAlternate)
        case "shift": flags.insert(.maskShift)
        default: return nil
        }
    }
    let code: CGKeyCode
    switch token {
    case "return", "enter": code = CGKeyCode(kVK_Return)
    case "kp_enter": code = CGKeyCode(kVK_ANSI_KeypadEnter)
    case "space": code = CGKeyCode(kVK_Space)
    case "tab": code = CGKeyCode(kVK_Tab)
    case "escape", "esc": code = CGKeyCode(kVK_Escape)
    case "backspace": code = CGKeyCode(kVK_Delete)
    case "delete": code = CGKeyCode(kVK_ForwardDelete)
    case "up", "arrowup": code = CGKeyCode(kVK_UpArrow)
    case "down", "arrowdown": code = CGKeyCode(kVK_DownArrow)
    case "left", "arrowleft": code = CGKeyCode(kVK_LeftArrow)
    case "right", "arrowright": code = CGKeyCode(kVK_RightArrow)
    case "a": code = CGKeyCode(kVK_ANSI_A)
    case "l": code = CGKeyCode(kVK_ANSI_L)
    case "r": code = CGKeyCode(kVK_ANSI_R)
    case "t": code = CGKeyCode(kVK_ANSI_T)
    case "v": code = CGKeyCode(kVK_ANSI_V)
    case "c": code = CGKeyCode(kVK_ANSI_C)
    case "w": code = CGKeyCode(kVK_ANSI_W)
    default: return nil
    }
    return (code, flags)
}

func postKey(pid: pid_t, code: CGKeyCode, flags: CGEventFlags = [], holdMs: UInt32 = 30) {
    let src = CGEventSource(stateID: .privateState)
    guard let d = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true),
          let u = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false) else {
        fputs("failed to create CGEvent\n", stderr)
        exit(4)
    }
    d.flags = flags
    u.flags = flags
    d.postToPid(pid)
    usleep(holdMs * 1000)
    u.postToPid(pid)
}

func activatePid(_ pid: pid_t) {
    guard let app = NSRunningApplication(processIdentifier: pid) else { return }
    if NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
        app.activate(options: [])
        for _ in 0..<25 {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { break }
            usleep(15_000)
        }
        usleep(40_000)
    }
}

guard let pid = resolveVisiblePid(target: appName) else {
    fputs("no visible window for \(appName)\n", stderr)
    exit(3)
}

if cmd == "resolve" {
    print("{\"ok\":true,\"pid\":\(pid)}")
    exit(0)
}

if cmd == "key", args.count >= 4 {
    guard let (code, flags) = keySpec(args[3]) else {
        fputs("unknown key spec: \(args[3])\n", stderr)
        exit(2)
    }
    let holdMs = args.count >= 5 ? (UInt32(args[4]) ?? 35) : 35
    activatePid(pid)
    postKey(pid: pid, code: code, flags: flags, holdMs: holdMs)
    print("{\"ok\":true,\"pid\":\(pid),\"key\":\"\(args[3])\",\"hold_ms\":\(holdMs)}")
    exit(0)
}

if cmd == "omnibox_go", args.count >= 4 {
    let text = args[3]
    activatePid(pid)

    // Backup all pasteboard items (preserving binary/image/RTF/string types)
    let pb = NSPasteboard.general
    var saved: [[(NSPasteboard.PasteboardType, Data)]] = []
    for item in pb.pasteboardItems ?? [] {
        var pairs: [(NSPasteboard.PasteboardType, Data)] = []
        for t in item.types {
            if let data = item.data(forType: t) {
                pairs.append((t, data))
            }
        }
        if !pairs.isEmpty { saved.append(pairs) }
    }

    pb.clearContents()
    pb.setString(text, forType: .string)

    postKey(pid: pid, code: CGKeyCode(kVK_ANSI_L), flags: .maskCommand, holdMs: 20)
    usleep(90_000)
    postKey(pid: pid, code: CGKeyCode(kVK_ANSI_V), flags: .maskCommand, holdMs: 20)
    usleep(130_000)
    postKey(pid: pid, code: CGKeyCode(kVK_Return), flags: [], holdMs: 35)
    usleep(180_000)

    // Restore original pasteboard items
    pb.clearContents()
    if !saved.isEmpty {
        let items = saved.map { pairs -> NSPasteboardItem in
            let it = NSPasteboardItem()
            for (t, d) in pairs { it.setData(d, forType: t) }
            return it
        }
        pb.writeObjects(items)
    }

    print("{\"ok\":true,\"pid\":\(pid),\"cmd\":\"omnibox_go\"}")
    exit(0)
}

fputs("unknown cmd: \(cmd)\n", stderr)
exit(2)
