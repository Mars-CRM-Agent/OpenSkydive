// openskydive://set: the agents' change_settings tool (src/agent/appsettings.js) changes the app's own
// settings in place, the same values the Settings window holds:
//   language=system|en|zh-Hans|zh-Hant   interface language (system follows macOS)
//   showInDock|listenOnOpen|voiceRewrite=true|false
//   speechLanguage=zh-CN|en-US|…|""      voice input language ("" is automatic)
//   messageSeconds=2…60                   seconds a finished run's result stays on screen
//   resultsAtBar=true|false              results under the bar (true) or where the run acted
//   barPlace=default|top_left|…|bottom_right, barNudge=up|down|left|right[:1…10], barLocked=true|false
//                                        where the command bar is and whether a drag moves it (place_bar, BarSpot)
//   pointClickMarks|pointShots=true|false once the user asks to mark: a click / a pointing word takes a shot
//   speakReplies=true|false              voice feedback (the live model's own voice)
//   voiceVolume=down|up|0…100            loudness of that voice (down and up are steps of 25 points)
//   launcherHotkey|stopHotkey=…           global shortcut chord (e.g. Option+Space, Ctrl+Option+Esc)
//   voiceKey=leftControl|fn|leftOption|rightOption|rightCommand|off
//   shortcutAction=reset|undo|current     restore defaults, undo last change, or read current shortcuts
//   reqId=…&port=…                        POSTs JSON result to http://127.0.0.1:<port>/agent/shortcut-reply
//   iconClick=voice|type|""              what a click on the Dock icon opens ("" follows listenOnOpen again)
// A new interface language applies at once, the command bar included (AppLanguage).
import AppKit
import Carbon.HIToolbox

@MainActor
enum SettingsLink {
    /// Applies the link to `settings`.
    static func apply(_ url: URL, to settings: AppSettings, model: HUDModel) {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        var map: [String: String] = [:]
        for item in items { if let v = item.value { map[item.name] = v } }
        if map["shortcutAction"] != nil || map["launcherHotkey"] != nil || map["stopHotkey"] != nil || map["voiceKey"] != nil {
            applyShortcuts(map, to: settings)
            return
        }
        var changed = false
        for item in items {
            guard let value = item.value else { continue }
            let flag = value == "true" ? true : value == "false" ? false : nil
            switch (item.name, flag) {
            case ("language", _):
                guard let language = AppLanguage(rawValue: value == "system" ? "" : value) else { return reject(url) }
                AppLanguage.choose(language)
            case ("showInDock", let on?): settings.showInDock = on
            case ("listenOnOpen", let on?): settings.listenOnOpen = on
            case ("voiceRewrite", let on?): settings.voiceRewrite = on
            case ("speakReplies", let on?): settings.speakReplies = on
            case ("resultsAtBar", let on?): settings.resultsAtBar = on
            case ("barLocked", let on?): settings.barLocked = on
            case ("barPlace", _), ("barNudge", _):
                guard let move = item.name == "barPlace" ? BarMove.place(value) : BarMove.nudge(value) else { return reject(url) }
                HUDPlacement.move(move)
            case ("pointClickMarks", let on?): settings.pointClickMarks = on
            case ("pointShots", let on?): settings.pointShots = on
            case ("speechLanguage", _): settings.speechLanguage = value
            case ("voiceVolume", _):
                let now = settings.voiceVolume * 100
                guard let n = value == "down" ? now - 25 : value == "up" ? now + 25 : Double(value) else { return reject(url) }
                settings.voiceVolume = min(1, max(0.1, n / 100)) // never silent: "别说话了" turns it off
            case ("messageSeconds", _):
                guard let n = Int(value), OutputExpiry.range.contains(n) else { return reject(url) }
                settings.messageSeconds = n
            case ("iconClick", _):
                guard value.isEmpty || IconClick(rawValue: value) != nil else { return reject(url) }
                settings.iconClick = IconClick(rawValue: value)
            default: return reject(url)
            }
            changed = true
        }
        if !changed { reject(url) }
    }

    private static func applyShortcuts(_ map: [String: String], to settings: AppSettings) {
        let reqId = map["reqId"] ?? ""
        let port = map["port"].flatMap(Int.init).flatMap({ $0 > 0 ? $0 : nil }) ?? settings.servicePort
        let prev = shortcutState(settings)
        if map["shortcutAction"] == "current" {
            postReply(port: port, payload: ["reqId": reqId, "ok": true, "current": prev])
            return
        }
        if map["shortcutAction"] == "reset" {
            settings.restoreDefaultShortcuts()
            postReply(port: port, payload: ["reqId": reqId, "ok": true, "previous": prev, "current": shortcutState(settings)])
            return
        }

        let nextLauncher: KeyCombo
        if let raw = map["launcherHotkey"] {
            guard let parsed = parseCombo(raw) else {
                return failShortcut(port: port, reqId: reqId, reason: "\"\(raw)\" is not a valid macOS shortcut.", suggestion: "Option+Space")
            }
            nextLauncher = parsed
        } else {
            nextLauncher = settings.launcherHotkey
        }

        let nextStop: KeyCombo
        if let raw = map["stopHotkey"] {
            if raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return failShortcut(port: port, reqId: reqId, reason: "The stop-task shortcut cannot be cleared.", suggestion: "Ctrl+Option+Esc")
            }
            guard let parsed = parseCombo(raw) else {
                return failShortcut(port: port, reqId: reqId, reason: "\"\(raw)\" is not a valid macOS shortcut.", suggestion: "Ctrl+Option+Esc")
            }
            nextStop = parsed
        } else {
            nextStop = settings.stopHotkey
        }

        if nextLauncher == nextStop {
            return failShortcut(port: port, reqId: reqId,
                                reason: "Open command bar and stop task cannot both use \(nextLauncher.display).",
                                suggestion: suggestMac(kind: "stop", avoid: [wireName(nextLauncher)]))
        }

        let nextVoice: String
        if let raw = map["voiceKey"] {
            guard VoiceKey(rawValue: raw) != nil else {
                return failShortcut(port: port, reqId: reqId, reason: "\"\(raw)\" is not a valid macOS voice key.", suggestion: "Left Control")
            }
            nextVoice = raw
        } else {
            nextVoice = settings.voiceKey
        }

        if map["launcherHotkey"] != nil {
            if let c = SystemShortcuts.conflict(with: nextLauncher) {
                return failShortcut(port: port, reqId: reqId,
                                    reason: "macOS uses \(nextLauncher.display) for \"\(c.name)\".",
                                    suggestion: suggestMac(kind: "launcher", avoid: [wireName(nextLauncher), wireName(nextStop)]))
            }
            if nextLauncher != settings.launcherHotkey && nextLauncher != settings.stopHotkey && !HotkeyCenter.canRegister(nextLauncher) {
                return failShortcut(port: port, reqId: reqId,
                                    reason: "\(nextLauncher.display) is already taken by another app.",
                                    suggestion: suggestMac(kind: "launcher", avoid: [wireName(nextLauncher), wireName(nextStop)]))
            }
        }
        if map["stopHotkey"] != nil {
            if let c = SystemShortcuts.conflict(with: nextStop) {
                return failShortcut(port: port, reqId: reqId,
                                    reason: "macOS uses \(nextStop.display) for \"\(c.name)\".",
                                    suggestion: suggestMac(kind: "stop", avoid: [wireName(nextStop), wireName(nextLauncher)]))
            }
            if nextStop != settings.stopHotkey && nextStop != settings.launcherHotkey && !HotkeyCenter.canRegister(nextStop) {
                return failShortcut(port: port, reqId: reqId,
                                    reason: "\(nextStop.display) is already taken by another app.",
                                    suggestion: suggestMac(kind: "stop", avoid: [wireName(nextStop), wireName(nextLauncher)]))
            }
        }

        settings.launcherHotkey = nextLauncher
        settings.stopHotkey = nextStop
        settings.voiceKey = nextVoice
        postReply(port: port, payload: ["reqId": reqId, "ok": true, "previous": prev, "current": shortcutState(settings)])
    }

    private static func shortcutState(_ settings: AppSettings) -> [String: String] {
        ["launcher": wireName(settings.launcherHotkey), "stop": wireName(settings.stopHotkey), "voiceKey": settings.voiceKey]
    }

    private static func failShortcut(port: Int, reqId: String, reason: String, suggestion: String) {
        postReply(port: port, payload: ["reqId": reqId, "ok": false, "reason": reason, "suggestion": suggestion])
    }

    private static func suggestMac(kind: String, avoid: [String]) -> String {
        let cands = kind == "stop"
            ? ["Ctrl+Option+Esc", "Ctrl+Shift+Esc", "Ctrl+Option+X", "Option+Shift+Esc"]
            : ["Option+Space", "Ctrl+Option+Space", "Ctrl+Shift+Space", "Option+Shift+K"]
        let skip = Set(avoid.map { $0.lowercased() })
        return cands.first { !skip.contains($0.lowercased()) } ?? cands[0]
    }

    private static func postReply(port: Int, payload: [String: Any]) {
        guard let url = URL(string: "http://127.0.0.1:\(port)/agent/shortcut-reply"),
              let body = try? JSONSerialization.data(withJSONObject: payload) else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        Task.detached { _ = try? await URLSession.shared.data(for: req) }
    }

    static func wireName(_ combo: KeyCombo) -> String {
        var parts: [String] = []
        if combo.modifiers & UInt32(controlKey) != 0 { parts.append("Ctrl") }
        if combo.modifiers & UInt32(optionKey) != 0 { parts.append("Option") }
        if combo.modifiers & UInt32(shiftKey) != 0 { parts.append("Shift") }
        if combo.modifiers & UInt32(cmdKey) != 0 { parts.append("Cmd") }
        parts.append(KeyCombo.keyName(combo.keyCode))
        return parts.joined(separator: "+")
    }

    static func parseCombo(_ text: String) -> KeyCombo? {
        let tokens = text.split(separator: "+").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard !tokens.isEmpty else { return nil }
        var mods: UInt32 = 0
        var keyCode: UInt32?
        for tok in tokens {
            switch tok.lowercased() {
            case "ctrl", "control": mods |= UInt32(controlKey); continue
            case "option", "alt", "opt": mods |= UInt32(optionKey); continue
            case "shift": mods |= UInt32(shiftKey); continue
            case "cmd", "command": mods |= UInt32(cmdKey); continue
            default: break
            }
            guard keyCode == nil, let code = macKeyCode(tok) else { return nil }
            keyCode = code
        }
        guard let code = keyCode, (mods & UInt32(controlKey | optionKey | cmdKey)) != 0 else { return nil }
        return KeyCombo(keyCode: code, modifiers: mods)
    }

    private static func macKeyCode(_ name: String) -> UInt32? {
        let map: [String: Int] = [
            "space": kVK_Space, "esc": kVK_Escape, "escape": kVK_Escape, "enter": kVK_Return, "return": kVK_Return,
            "tab": kVK_Tab, "backspace": kVK_Delete, "delete": kVK_ForwardDelete,
            "a": kVK_ANSI_A, "b": kVK_ANSI_B, "c": kVK_ANSI_C, "d": kVK_ANSI_D, "e": kVK_ANSI_E, "f": kVK_ANSI_F,
            "g": kVK_ANSI_G, "h": kVK_ANSI_H, "i": kVK_ANSI_I, "j": kVK_ANSI_J, "k": kVK_ANSI_K, "l": kVK_ANSI_L,
            "m": kVK_ANSI_M, "n": kVK_ANSI_N, "o": kVK_ANSI_O, "p": kVK_ANSI_P, "q": kVK_ANSI_Q, "r": kVK_ANSI_R,
            "s": kVK_ANSI_S, "t": kVK_ANSI_T, "u": kVK_ANSI_U, "v": kVK_ANSI_V, "w": kVK_ANSI_W, "x": kVK_ANSI_X,
            "y": kVK_ANSI_Y, "z": kVK_ANSI_Z, "0": kVK_ANSI_0, "1": kVK_ANSI_1, "2": kVK_ANSI_2, "3": kVK_ANSI_3,
            "4": kVK_ANSI_4, "5": kVK_ANSI_5, "6": kVK_ANSI_6, "7": kVK_ANSI_7, "8": kVK_ANSI_8, "9": kVK_ANSI_9,
            ".": kVK_ANSI_Period, ",": kVK_ANSI_Comma, "/": kVK_ANSI_Slash, ";": kVK_ANSI_Semicolon,
            "-": kVK_ANSI_Minus, "=": kVK_ANSI_Equal, "[": kVK_ANSI_LeftBracket, "]": kVK_ANSI_RightBracket,
            "\\": kVK_ANSI_Backslash, "'": kVK_ANSI_Quote, "`": kVK_ANSI_Grave,
            "f1": kVK_F1, "f2": kVK_F2, "f3": kVK_F3, "f4": kVK_F4, "f5": kVK_F5, "f6": kVK_F6,
            "f7": kVK_F7, "f8": kVK_F8, "f9": kVK_F9, "f10": kVK_F10, "f11": kVK_F11, "f12": kVK_F12,
        ]
        return map[name.lowercased()].map(UInt32.init)
    }

    private static func reject(_ url: URL) { NSLog("OpenSkydive: unusable link \(url)") }
}
