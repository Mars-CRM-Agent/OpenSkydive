// The menu bar's diagnostics (docs/account.md "Diagnostics from the menu"): "Copy Diagnostic ID" and "Send Diagnostic
// Logs…". Both work without the Settings window and without an account: the service answers them, and while it is
// down the app runs the service's own one-shot command (OfflineLogs.swift). The Windows tray does the same
// (app-win Shell/TrayDiagnostics.cs) with the same words.
import AppKit

@MainActor
final class MenuDiagnostics {
    private let base: () -> URL
    /// An upload is running: the menu shows it and offers no second one.
    private(set) var sending = false

    init(base: @escaping () -> URL) { self.base = base }

    var sendTitle: String { sending ? String(ui: "Sending Diagnostic Logs…") : String(ui: "Send Diagnostic Logs…") }

    func copyId() {
        Task {
            do {
                let d = try await AccountClient(base: base()).diagnosticId()
                Self.copy(d.id)
                Self.alert(String(ui: "Diagnostic ID copied"), d.id + "\n" + String(ui: "Paste it to support."))
            } catch {
                Self.alert(String(ui: "Could not read the diagnostic ID"), error.localizedDescription)
            }
        }
    }

    func sendLogs() {
        guard !sending else { return }
        let client = AccountClient(base: base())
        Task {
            let files: [AccountFile]
            do { files = try await client.logFiles() } catch {
                Self.alert(String(ui: "Logs not sent"), error.localizedDescription); return
            }
            guard Self.consent(files) else { return }
            sending = true
            defer { sending = false }
            do {
                let id = try await client.sendLogs(note: "")
                Self.copy(id)
                Self.alert(String(ui: "Logs sent"), String(ui: "Code \(id) is copied. Paste it to support."))
            } catch let e as AccountError where e.code == "signed_out" {
                // The account server takes no upload without an account (yet): the service's words, translated here.
                Self.alert(String(ui: "Logs not sent"), String(ui: "Sending logs without signing in is not available yet. Sign in to OpenSkydive, then send them again."))
            } catch {
                Self.alert(String(ui: "Logs not sent"), error.localizedDescription)
            }
        }
    }

    /// The consent dialog: what goes, what is removed first, every file with its size.
    private static func consent(_ files: [AccountFile]) -> Bool {
        let list = files.map { "\($0.name)  \(ByteCountFormatter.string(fromByteCount: Int64($0.bytes), countStyle: .file))" }
        let alert = NSAlert()
        alert.messageText = String(ui: "Send diagnostic logs to OpenSkydive support?")
        alert.informativeText = String(ui: "Your name, email, computer name, folder paths, keys and tokens are removed first. What you type or say and what is on screen are never sent.")
            + "\n\n" + list.joined(separator: "\n")
        alert.addButton(withTitle: String(ui: "Send"))
        alert.addButton(withTitle: String(ui: "Cancel"))
        NSApp.activate(ignoringOtherApps: true)
        return alert.runModal() == .alertFirstButtonReturn
    }

    private static func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    private static func alert(_ title: String, _ text: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }
}
