import Foundation

/// A named key (`BackSpace`, `Delete`, `Return`, arrows) as an AppKit menu item's key equivalent.
/// A menu item shows its shortcut through `AXMenuItemCmdChar`, `AXMenuItemCmdVirtualKey` and
/// `AXMenuItemCmdModifiers` (bit 0 Shift, bit 1 Option, bit 2 Control, bit 3 = no Command).
/// Photos' "Delete N Photos" is Command + Backspace: char U+0008, virtual key 51, modifiers 0; its
/// "Delete Photo" is a bare Backspace (modifiers 8). Posted to a background app, such keys did
/// nothing (2026-12-21: three Delete chords returned ok and the library still held the duplicate),
/// while the matching menu item can be chosen by AXPress without bringing the app forward.
public struct MenuKey: Equatable {
    /// The key equivalent character a menu item may show for this key.
    public let char: String
    /// Virtual key codes that count as this key (the Mac "delete" key is Backspace; Fn+delete is 117).
    public let virtualKeys: [Int]
    /// AXMenuItemCmdModifiers the item must have.
    public let axModifiers: Int
    /// True when the spec has no Command key: only a bare key's own menu item (bit 3) matches.
    public var bare: Bool { axModifiers & 8 != 0 }

    static let named: [String: (String, [Int])] = [
        "backspace": ("\u{8}", [51]),
        "delete": ("\u{8}", [51, 117]),
        "forwarddelete": ("\u{7f}", [117]),
        "return": ("\r", [36, 76]),
        "enter": ("\r", [36, 76]),
        "escape": ("\u{1b}", [53]),
        "esc": ("\u{1b}", [53]),
        "tab": ("\t", [48]),
        "space": (" ", [49]),
        "left": ("\u{f702}", [123]),
        "right": ("\u{f703}", [124]),
        "up": ("\u{f700}", [126]),
        "down": ("\u{f701}", [125]),
        "home": ("\u{f729}", [115]),
        "end": ("\u{f72b}", [119]),
        "page_up": ("\u{f72c}", [116]),
        "prior": ("\u{f72c}", [116]),
        "page_down": ("\u{f72d}", [121]),
        "next": ("\u{f72d}", [121]),
    ]

    /// The menu key of a named key spec (`cmd+BackSpace`, `BackSpace`, `cmd+shift+Left`), or nil for
    /// single characters (ShortcutSpec.parseCmd covers those) and unknown keys or modifiers.
    public static func parse(_ spec: String) -> MenuKey? {
        let parts = spec.split(separator: "+")
            .map { String($0).trimmingCharacters(in: .whitespaces).lowercased() }
            .filter { !$0.isEmpty }
        guard let key = parts.last, let (char, keys) = named[key] else { return nil }
        var axMod = 0
        var cmd = false
        for mod in parts.dropLast() {
            switch mod {
            case "cmd", "command", "super", "meta": cmd = true
            case "shift": axMod |= 1
            case "alt", "opt", "option": axMod |= 2
            case "ctrl", "control": axMod |= 4
            default: return nil
            }
        }
        if !cmd { axMod |= 8 }
        return MenuKey(char: char, virtualKeys: keys, axModifiers: axMod)
    }

    /// True when a menu item with these attributes has this key as its shortcut.
    public func matches(itemChar: String, itemVirtualKey: Int?, itemModifiers: Int) -> Bool {
        itemModifiers == axModifiers && sameKey(itemChar: itemChar, itemVirtualKey: itemVirtualKey)
    }

    /// True when a menu item's shortcut is this key, whatever its modifiers. Photos lists "删除1张照片"
    /// twice, as cmd+Backspace and as a bare Backspace; in its grid only the bare one is enabled
    /// (2026-12-21), so a disabled item may be chosen through its enabled twin of the same title.
    public func sameKey(itemChar: String, itemVirtualKey: Int?) -> Bool {
        if let vk = itemVirtualKey, vk != 0 || itemChar.isEmpty { return virtualKeys.contains(vk) }
        return !itemChar.isEmpty && itemChar == char
    }

    /// Bare keys chosen through the menu: only the deleting ones. A bare Return or arrow in a menu is
    /// rare and the same keys drive lists and dialogs, so those keep their plain key events.
    public var menuWorthy: Bool { !bare || char == "\u{8}" || char == "\u{7f}" }
}
