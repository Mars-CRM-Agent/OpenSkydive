import AppKit
import ApplicationServices
import Foundation
import OSDNativeSupport

/// `route: "skylight"` for an inactive Electron editor: type and press keys without taking the
/// front. The app gets an application-activated record for its window (to that process only),
/// the editor gets AX focus, and the keys go out on the SkyLight route with the authentication
/// message (SkyLight.swift). Text is confirmed by AX readback; when nothing landed the caller
/// falls back to ElectronFocus's brief focus, and partial text is never resent.
enum ElectronBackground {
    static func type(app: ResolvedApp, text: String) throws -> [String: Any]? {
        guard InputRoute.useSkyLight(for: app.pid), let win = AppResolver.mainWindow(pid: app.pid) else { return nil }
        AXHelpers.enableManualAccessibilityIfNeeded(pid: app.pid)
        guard let el = try TextInput.findEditableElement(pid: app.pid, isElectron: true) else { return nil }
        let before = AXHelpers.str(el, kAXValueAttribute)
        let t0 = Date()
        guard try withActivation(pid: app.pid, windowID: win.id, body: {
            _ = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            usleep(15_000)
            try TextInput.sendWindowTaggedText(pid: app.pid, text: text, paceUs: 5_000)
        }) else { return nil }
        let after = wait(el, before: before, wanted: text, timeoutMs: 900)
        switch PartialLanding.evaluate(before: before, after: after, wanted: text) {
        case .complete:
            return ["route": "skylight", "effect": "confirmed", "evidence": "ax readback matched", "focusTaken": false, "verified": true, "ms": ms(since: t0)]
        case .unchanged:
            return nil
        case .corrupted, .sendSuffix:
            let landed = after.hasPrefix(before) ? String(after.dropFirst(before.count)) : after
            throw NativeError.needsFocus("skylight route landed partial text in the Electron editor; not resending (landed \(landed.prefix(80).debugDescription))")
        }
    }

    /// Keys carry no readback: the reply says the route was used, not that the key took effect.
    static func key(app: ResolvedApp, spec: String) throws -> [String: Any]? {
        guard InputRoute.useSkyLight(for: app.pid), let win = AppResolver.mainWindow(pid: app.pid) else { return nil }
        let t0 = Date()
        guard try withActivation(pid: app.pid, windowID: win.id, body: {
            try KeyInput.press(pid: app.pid, spec: spec)
            usleep(60_000)
        }) else { return nil }
        return ["route": "skylight", "effect": "unverifiable", "hint": "keys have no readback; verify with a wait or observe", "focusTaken": false, "verified": false, "ms": ms(since: t0)]
    }

    private static func withActivation(pid: pid_t, windowID: CGWindowID, body: () throws -> Void) throws -> Bool {
        guard SkyLight.makeKey(pid: pid, windowID: windowID) else { return false }
        usleep(50_000)
        defer { SkyLight.postActivation(pid: pid, windowID: windowID, active: false) }
        try body()
        return true
    }

    private static func wait(_ el: AXUIElement, before: String, wanted: String, timeoutMs: Int) -> String {
        let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000)
        while true {
            let now = AXHelpers.str(el, kAXValueAttribute)
            if PartialLanding.evaluate(before: before, after: now, wanted: wanted) == .complete || Date() >= deadline {
                return now
            }
            usleep(20_000)
        }
    }

    private static func ms(since t0: Date) -> Int { Int(Date().timeIntervalSince(t0) * 1000) }
}
