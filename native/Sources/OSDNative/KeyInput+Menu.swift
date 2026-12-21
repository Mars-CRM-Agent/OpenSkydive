import AppKit
import ApplicationServices
import Foundation
import OSDNativeSupport

// Menu items as the route for shortcuts: the item a key equivalent names, found in the menu bar by
// its shortcut attributes, and pressed by AXPress when posted keys would not reach a background app.
extension KeyInput {
    fileprivate static func findMenuItem(pid: pid_t, key want: String, axMod: Int) -> AXUIElement? {
        findMenuItem(pid: pid) { char, _, mod in char.uppercased() == want && mod == axMod }
    }

    /// The first menu bar item whose shortcut attributes (char, virtual key, modifiers) pass `match`,
    /// and the item itself `also`.
    fileprivate static func findMenuItem(pid: pid_t, match: (String, Int?, Int) -> Bool, where also: (AXUIElement) -> Bool = { _ in true }) -> AXUIElement? {
        guard AXIsProcessTrusted() else { return nil }
        let appEl = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(appEl, 1.0) // a busy Photos (loading its library) answered menu reads late
        guard let bar = AXHelpers.attr(appEl, kAXMenuBarAttribute) else { return nil }
        for top in AXHelpers.children(bar as! AXUIElement) {
            for menu in AXHelpers.children(top) {
                for item in AXHelpers.children(menu) {
                    let char = AXHelpers.str(item, "AXMenuItemCmdChar")
                    let vk = (AXHelpers.attr(item, "AXMenuItemCmdVirtualKey") as? NSNumber)?.intValue
                    if char.isEmpty && vk == nil { continue }
                    let itemMod = (AXHelpers.attr(item, "AXMenuItemCmdModifiers") as? NSNumber)?.intValue ?? 0
                    if match(char, vk, itemMod) && also(item) { return item }
                }
            }
        }
        return nil
    }

    /// Choose the enabled menu item whose shortcut is the named key `spec` (`cmd+BackSpace`, a bare
    /// `BackSpace` outside text), by AXPress, without activating the app. Returns the item's title,
    /// or nil when no such item is enabled (the caller then posts the key as before).
    static func pressMenuKey(pid: pid_t, spec: String) -> String? {
        guard let key = namedMenuKey(pid: pid, spec: spec),
              var item = findMenuItem(pid: pid, match: { key.matches(itemChar: $0, itemVirtualKey: $1, itemModifiers: $2) }) else { return nil }
        if AXHelpers.bool(item, kAXEnabledAttribute) != true {
            // Its enabled twin: the same command under the same title, on the same key with other modifiers.
            let title = AXHelpers.str(item, kAXTitleAttribute)
            guard !title.isEmpty, let twin = findMenuItem(pid: pid, match: { c, v, _ in key.sameKey(itemChar: c, itemVirtualKey: v) }, where: {
                AXHelpers.str($0, kAXTitleAttribute) == title && AXHelpers.bool($0, kAXEnabledAttribute) == true
            }) else { return nil }
            item = twin
        }
        guard AXUIElementPerformAction(item, kAXPressAction as CFString) == .success else { return nil }
        return AXHelpers.str(item, kAXTitleAttribute)
    }

    /// The title of the named key's menu item when the app shows it disabled (with the app in front:
    /// nothing it acts on is selected), or nil.
    static func disabledMenuKey(pid: pid_t, spec: String) -> String? {
        guard let key = namedMenuKey(pid: pid, spec: spec),
              let item = findMenuItem(pid: pid, match: { key.matches(itemChar: $0, itemVirtualKey: $1, itemModifiers: $2) }),
              AXHelpers.bool(item, kAXEnabledAttribute) == false else { return nil }
        return AXHelpers.str(item, kAXTitleAttribute)
    }


    /// A Command delete chord (cmd+BackSpace, cmd+Delete) for an app whose focus is not in text. It
    /// always takes the brief-focus route, which retries its menu item for a second: on a busy app
    /// (Photos loading after launch) the background menu read timed out and the posted key did nothing.
    static func isDeleteChordOutsideText(pid: pid_t, spec: String) -> Bool {
        guard let key = MenuKey.parse(spec), !key.bare, key.char == "\u{8}" || key.char == "\u{7f}" else { return false }
        return !focusInText(pid: pid)
    }
    /// The named key of `spec` when it may be chosen from the menu: a chord, or a bare delete key outside text.
    private static func namedMenuKey(pid: pid_t, spec: String) -> MenuKey? {
        guard let key = MenuKey.parse(spec), key.menuWorthy else { return nil }
        return key.bare && focusInText(pid: pid) ? nil : key
    }

    /// True when the app's focused element takes typed text, where a bare Backspace edits it.
    private static func focusInText(pid: pid_t) -> Bool {
        let appEl = AXUIElementCreateApplication(pid)
        guard let el = AXHelpers.attr(appEl, kAXFocusedUIElementAttribute) else { return false }
        let role = AXHelpers.str(el as! AXUIElement, kAXRoleAttribute)
        return ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXWebArea"].contains(role)
    }

    /// True when `spec` is a Command shortcut whose matching AppKit menu item is disabled while the
    /// app is inactive, or a sheet/panel key (`cmd+shift+g`, `Return`) while an Open/Save panel is open.
    static func needsBriefFocusForMenuShortcut(pid: pid_t, spec: String) -> Bool {
        let lower = spec.trimmingCharacters(in: .whitespaces).lowercased()
        if (lower == "return" || lower == "enter"), let win = AXHelpers.mainWindowElement(pid: pid) {
            if AXHelpers.str(win, kAXIdentifierAttribute).lowercased().contains("panel") { return true }
        }
        // A named key's menu item (Photos: cmd+BackSpace "删除照片") that the inactive app has disabled:
        // AppKit validates its actions against the key window, which a background app does not have, so
        // the item enables only with the app in front (2026-12-21: disabled even with its menu opened).
        if let key = namedMenuKey(pid: pid, spec: spec) {
            guard let item = findMenuItem(pid: pid, match: { key.matches(itemChar: $0, itemVirtualKey: $1, itemModifiers: $2) }) else { return false }
            return AXHelpers.bool(item, kAXEnabledAttribute) == false
        }
        guard let (want, axMod) = ShortcutSpec.parseCmd(spec) else { return false }
        if want == "G" && axMod == 1, let win = AXHelpers.mainWindowElement(pid: pid) {
            let winId = AXHelpers.str(win, kAXIdentifierAttribute).lowercased()
            let hasSheet = ((AXHelpers.attr(win, "AXSheets") as? [AnyObject])?.isEmpty == false)
            if hasSheet || winId.contains("panel") { return true }
        }
        guard let item = findMenuItem(pid: pid, key: want, axMod: axMod) else { return false }
        return AXHelpers.bool(item, kAXEnabledAttribute) == false
    }

    /// Invoke an enabled AppKit menu item matching a Command shortcut via AXPress.
    /// More reliable than synthetic Shift+Cmd CGEvents for menu items like Make Plain Text.
    static func pressMenuShortcut(pid: pid_t, spec: String) -> Bool {
        guard let (want, axMod) = ShortcutSpec.parseCmd(spec),
              let item = findMenuItem(pid: pid, key: want, axMod: axMod),
              AXHelpers.bool(item, kAXEnabledAttribute) == true else { return false }
        return AXUIElementPerformAction(item, kAXPressAction as CFString) == .success
    }
}
