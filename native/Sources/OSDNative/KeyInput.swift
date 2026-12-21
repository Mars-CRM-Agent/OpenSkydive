import AppKit
import ApplicationServices
import Carbon
import CoreGraphics
import Foundation
import OSDNativeSupport

/// Parses xdotool-style key specifications (`Return`, `Escape`, `super+a`, `ctrl+shift+Tab`)
/// and posts CGEvent keystrokes directly to a target process without activating it or stealing focus.
enum KeyInput {
    static func press(pid: pid_t, spec: String) throws {
        guard AXIsProcessTrusted() else {
            throw NativeError.permission("accessibility")
        }
        let parts = spec.split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard let keyToken = parts.last else {
            throw NativeError.invalidArgs("empty key spec")
        }

        var flags: CGEventFlags = []
        for mod in parts.dropLast() {
            switch mod.lowercased() {
            case "super", "cmd", "command", "meta": flags.insert(.maskCommand)
            case "ctrl", "control": flags.insert(.maskControl)
            case "alt", "opt", "option": flags.insert(.maskAlternate)
            case "shift": flags.insert(.maskShift)
            case "fn": flags.insert(.maskSecondaryFn)
            default:
                throw NativeError.invalidArgs("unknown modifier: \(mod)")
            }
        }

        guard let (code, needsShift) = keyCode(for: keyToken) else {
            throw NativeError.invalidArgs("unknown key: \(keyToken)")
        }
        if needsShift { flags.insert(.maskShift) }
        let (chars, charsIgnoring) = keyCharacters(for: keyToken, flags: flags)
        try postKey(pid: pid, keyCode: code, flags: flags, chars: chars, charsIgnoring: charsIgnoring)
    }

    static func postKey(
        pid: pid_t, keyCode: CGKeyCode, flags: CGEventFlags = [], unicode: [UniChar]? = nil,
        chars: String? = nil, charsIgnoring: String? = nil, paceUs: useconds_t = 8_000,
        windowID: CGWindowID? = nil
    ) throws {
        if let winID = windowID {
            try postKeyToWindow(pid: pid, winID: winID, keyCode: keyCode, flags: flags, unicode: unicode, chars: chars, charsIgnoring: charsIgnoring, paceUs: paceUs)
            return
        }
        try withTargetWindow(pid: pid) { winID in
            try postKeyToWindow(pid: pid, winID: winID, keyCode: keyCode, flags: flags, unicode: unicode, chars: chars, charsIgnoring: charsIgnoring, paceUs: paceUs)
        }
    }

    /// Resolve the target window and hold it as AXMain once across a batch of keystrokes, avoiding
    /// per-character CGWindowList and AX IPC that stalls background apps and drops characters.
    static func withTargetWindow<T>(pid: pid_t, body: (CGWindowID) throws -> T) rethrows -> T {
        let winID = AppResolver.mainWindow(pid: pid)?.id ?? 0
        return try withKeyWindow(pid: pid, targetID: winID) { try body(winID) }
    }

    private static func postKeyToWindow(
        pid: pid_t, winID: CGWindowID, keyCode: CGKeyCode, flags: CGEventFlags, unicode: [UniChar]?,
        chars: String?, charsIgnoring: String?, paceUs: useconds_t
    ) throws {
        let evChars = unicode.map { String(utf16CodeUnits: $0, count: $0.count) } ?? chars ?? ""
        let evCharsIgnoring = unicode.map { String(utf16CodeUnits: $0, count: $0.count) } ?? charsIgnoring ?? evChars
        let nsFlags = toNSFlags(flags)
        let down: CGEvent
        let up: CGEvent
        if winID != 0,
           let nsDown = NSEvent.keyEvent(
               with: .keyDown, location: .zero, modifierFlags: nsFlags,
               timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: Int(winID),
               context: nil, characters: evChars, charactersIgnoringModifiers: evCharsIgnoring,
               isARepeat: false, keyCode: keyCode
           )?.cgEvent,
           let nsUp = NSEvent.keyEvent(
               with: .keyUp, location: .zero, modifierFlags: nsFlags,
               timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: Int(winID),
               context: nil, characters: evChars, charactersIgnoringModifiers: evCharsIgnoring,
               isARepeat: false, keyCode: keyCode
           )?.cgEvent {
            down = nsDown
            up = nsUp
        } else if let cgDown = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true),
                  let cgUp = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false) {
            down = cgDown
            up = cgUp
        } else {
            throw NativeError.failed("failed to create CGEvent for keyCode \(keyCode)")
        }
        down.flags = flags
        up.flags = flags
        if let u = unicode, !u.isEmpty {
            u.withUnsafeBufferPointer { buf in
                down.keyboardSetUnicodeString(stringLength: buf.count, unicodeString: buf.baseAddress)
                up.keyboardSetUnicodeString(stringLength: buf.count, unicodeString: buf.baseAddress)
            }
        }
        let useSL = InputRoute.useSkyLight(for: pid)
        if useSL { SkyLight.post(down, to: pid, keyboard: true) } else { down.postToPid(pid) }
        usleep(paceUs)
        if useSL { SkyLight.post(up, to: pid, keyboard: true) } else { up.postToPid(pid) }
        usleep(paceUs)
    }

    /// Apps route CGEvent keystrokes to their key/main window rather than the event's windowNumber.
    /// Temporarily make `targetID` the app's AX main window when it differs, and restore the
    /// previous one afterwards, without activating the app or stealing on-screen focus.
    private static func withKeyWindow<T>(pid: pid_t, targetID: CGWindowID, body: () throws -> T) rethrows -> T {
        guard targetID != 0 else { return try body() }
        let appEl = AXUIElementCreateApplication(pid)
        let prevMain = AXHelpers.attr(appEl, kAXMainWindowAttribute).map { $0 as! AXUIElement }
        if prevMain.flatMap(AXHelpers.windowID(of:)) == targetID {
            return try body()
        }
        guard let wins = AXHelpers.attr(appEl, kAXWindowsAttribute) as? [AXUIElement],
              let targetWin = wins.first(where: { AXHelpers.windowID(of: $0) == targetID }) else {
            return try body()
        }
        let switched = AXUIElementSetAttributeValue(targetWin, kAXMainAttribute as CFString, kCFBooleanTrue) == .success
        defer {
            if switched, let prevMain {
                _ = AXUIElementSetAttributeValue(prevMain, kAXMainAttribute as CFString, kCFBooleanTrue)
            }
        }
        return try body()
    }

    private static func toNSFlags(_ flags: CGEventFlags) -> NSEvent.ModifierFlags {
        var out: NSEvent.ModifierFlags = []
        if flags.contains(.maskCommand) { out.insert(.command) }
        if flags.contains(.maskControl) { out.insert(.control) }
        if flags.contains(.maskAlternate) { out.insert(.option) }
        if flags.contains(.maskShift) { out.insert(.shift) }
        if flags.contains(.maskSecondaryFn) { out.insert(.function) }
        return out
    }


    /// Characters for `NSEvent.keyEvent` so AppKit menu key equivalents (`cmd+s`, `cmd+shift+t`)
    /// see real `characters` and `charactersIgnoringModifiers` (which preserves Shift in AppKit).
    static func keyCharacters(for token: String, flags: CGEventFlags) -> (String, String) {
        switch token.lowercased() {
        case "return", "enter", "kp_enter": return ("\r", "\r")
        case "tab": return ("\t", "\t")
        case "space": return (" ", " ")
        case "escape", "esc": return ("\u{1b}", "\u{1b}")
        case "backspace": return ("\u{7f}", "\u{7f}")
        case "delete": return ("\u{f728}", "\u{f728}")
        default: break
        }
        if let ch = KeysymAlias.character(for: token) {
            let s = String(ch)
            return (s, s)
        }
        return ShortcutSpec.letterCharacters(for: token, shift: flags.contains(.maskShift)) ?? ("", "")
    }

    /// Map an xdotool key name or single ASCII character to (macOS virtual keycode, shift required).
    static func keyCode(for token: String) -> (CGKeyCode, Bool)? {
        if let named = namedKeys[token.lowercased()] {
            return (named, false)
        }
        if let ch = KeysymAlias.character(for: token), let mapped = asciiKeys[ch] {
            return mapped
        }
        if token.count == 1, let ch = token.first {
            if let mapped = asciiKeys[ch] { return mapped }
            if ch.isUppercase, let lower = ch.lowercased().first, let mapped = asciiKeys[lower] {
                return (mapped.0, true)
            }
        }
        return nil
    }

    private static let namedKeys: [String: CGKeyCode] = [
        "return": CGKeyCode(kVK_Return), "enter": CGKeyCode(kVK_Return),
        "kp_enter": CGKeyCode(kVK_ANSI_KeypadEnter), "kp_multiply": CGKeyCode(kVK_ANSI_KeypadMultiply),
        "kp_add": CGKeyCode(kVK_ANSI_KeypadPlus), "kp_subtract": CGKeyCode(kVK_ANSI_KeypadMinus),
        "kp_divide": CGKeyCode(kVK_ANSI_KeypadDivide), "kp_decimal": CGKeyCode(kVK_ANSI_KeypadDecimal),
        "kp_equal": CGKeyCode(kVK_ANSI_KeypadEquals), "tab": CGKeyCode(kVK_Tab),
        "space": CGKeyCode(kVK_Space), "backspace": CGKeyCode(kVK_Delete),
        "delete": CGKeyCode(kVK_ForwardDelete), "escape": CGKeyCode(kVK_Escape), "esc": CGKeyCode(kVK_Escape),
        "left": CGKeyCode(kVK_LeftArrow), "right": CGKeyCode(kVK_RightArrow),
        "up": CGKeyCode(kVK_UpArrow), "down": CGKeyCode(kVK_DownArrow),
        "home": CGKeyCode(kVK_Home), "end": CGKeyCode(kVK_End),
        "page_up": CGKeyCode(kVK_PageUp), "prior": CGKeyCode(kVK_PageUp),
        "page_down": CGKeyCode(kVK_PageDown), "next": CGKeyCode(kVK_PageDown),
        "f1": CGKeyCode(kVK_F1), "f2": CGKeyCode(kVK_F2), "f3": CGKeyCode(kVK_F3),
        "f4": CGKeyCode(kVK_F4), "f5": CGKeyCode(kVK_F5), "f6": CGKeyCode(kVK_F6),
        "f7": CGKeyCode(kVK_F7), "f8": CGKeyCode(kVK_F8), "f9": CGKeyCode(kVK_F9),
        "f10": CGKeyCode(kVK_F10), "f11": CGKeyCode(kVK_F11), "f12": CGKeyCode(kVK_F12),
        "minus": CGKeyCode(kVK_ANSI_Minus), "equal": CGKeyCode(kVK_ANSI_Equal),
        "plus": CGKeyCode(kVK_ANSI_KeypadPlus), "slash": CGKeyCode(kVK_ANSI_Slash),
        "period": CGKeyCode(kVK_ANSI_Period), "comma": CGKeyCode(kVK_ANSI_Comma),
    ]

    private static let asciiKeys: [Character: (CGKeyCode, Bool)] = [
        "a": (CGKeyCode(kVK_ANSI_A), false), "b": (CGKeyCode(kVK_ANSI_B), false),
        "c": (CGKeyCode(kVK_ANSI_C), false), "d": (CGKeyCode(kVK_ANSI_D), false),
        "e": (CGKeyCode(kVK_ANSI_E), false), "f": (CGKeyCode(kVK_ANSI_F), false),
        "g": (CGKeyCode(kVK_ANSI_G), false), "h": (CGKeyCode(kVK_ANSI_H), false),
        "i": (CGKeyCode(kVK_ANSI_I), false), "j": (CGKeyCode(kVK_ANSI_J), false),
        "k": (CGKeyCode(kVK_ANSI_K), false), "l": (CGKeyCode(kVK_ANSI_L), false),
        "m": (CGKeyCode(kVK_ANSI_M), false), "n": (CGKeyCode(kVK_ANSI_N), false),
        "o": (CGKeyCode(kVK_ANSI_O), false), "p": (CGKeyCode(kVK_ANSI_P), false),
        "q": (CGKeyCode(kVK_ANSI_Q), false), "r": (CGKeyCode(kVK_ANSI_R), false),
        "s": (CGKeyCode(kVK_ANSI_S), false), "t": (CGKeyCode(kVK_ANSI_T), false),
        "u": (CGKeyCode(kVK_ANSI_U), false), "v": (CGKeyCode(kVK_ANSI_V), false),
        "w": (CGKeyCode(kVK_ANSI_W), false), "x": (CGKeyCode(kVK_ANSI_X), false),
        "y": (CGKeyCode(kVK_ANSI_Y), false), "z": (CGKeyCode(kVK_ANSI_Z), false),
        "0": (CGKeyCode(kVK_ANSI_0), false), "1": (CGKeyCode(kVK_ANSI_1), false),
        "2": (CGKeyCode(kVK_ANSI_2), false), "3": (CGKeyCode(kVK_ANSI_3), false),
        "4": (CGKeyCode(kVK_ANSI_4), false), "5": (CGKeyCode(kVK_ANSI_5), false),
        "6": (CGKeyCode(kVK_ANSI_6), false), "7": (CGKeyCode(kVK_ANSI_7), false),
        "8": (CGKeyCode(kVK_ANSI_8), false), "9": (CGKeyCode(kVK_ANSI_9), false),
        " ": (CGKeyCode(kVK_Space), false),
        "-": (CGKeyCode(kVK_ANSI_Minus), false), "_": (CGKeyCode(kVK_ANSI_Minus), true),
        "=": (CGKeyCode(kVK_ANSI_Equal), false), "+": (CGKeyCode(kVK_ANSI_Equal), true),
        "[": (CGKeyCode(kVK_ANSI_LeftBracket), false), "{": (CGKeyCode(kVK_ANSI_LeftBracket), true),
        "]": (CGKeyCode(kVK_ANSI_RightBracket), false), "}": (CGKeyCode(kVK_ANSI_RightBracket), true),
        "\\": (CGKeyCode(kVK_ANSI_Backslash), false), "|": (CGKeyCode(kVK_ANSI_Backslash), true),
        ";": (CGKeyCode(kVK_ANSI_Semicolon), false), ":": (CGKeyCode(kVK_ANSI_Semicolon), true),
        "'": (CGKeyCode(kVK_ANSI_Quote), false), "\"": (CGKeyCode(kVK_ANSI_Quote), true),
        ",": (CGKeyCode(kVK_ANSI_Comma), false), "<": (CGKeyCode(kVK_ANSI_Comma), true),
        ".": (CGKeyCode(kVK_ANSI_Period), false), ">": (CGKeyCode(kVK_ANSI_Period), true),
        "/": (CGKeyCode(kVK_ANSI_Slash), false), "?": (CGKeyCode(kVK_ANSI_Slash), true),
        "`": (CGKeyCode(kVK_ANSI_Grave), false), "~": (CGKeyCode(kVK_ANSI_Grave), true),
        "!": (CGKeyCode(kVK_ANSI_1), true), "@": (CGKeyCode(kVK_ANSI_2), true),
        "#": (CGKeyCode(kVK_ANSI_3), true), "$": (CGKeyCode(kVK_ANSI_4), true),
        "%": (CGKeyCode(kVK_ANSI_5), true), "^": (CGKeyCode(kVK_ANSI_6), true),
        "&": (CGKeyCode(kVK_ANSI_7), true), "*": (CGKeyCode(kVK_ANSI_8), true),
        "(": (CGKeyCode(kVK_ANSI_9), true), ")": (CGKeyCode(kVK_ANSI_0), true),
    ]
}
