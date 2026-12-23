// The pairing window (docs/clients/pairing.md): another app on this Mac asks to use OpenSkydive. The request comes
// from a local program OpenSkydive cannot verify, so Deny is the default button and the user is asked to compare the
// 6-digit code with the one the other app shows. Closing the window denies; an expired request closes it.
import AppKit
import SwiftUI

struct PairView: View {
    let request: PairedBar.PairRequest
    let answer: (Bool) -> Void

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "link.badge.plus")
                .font(.system(size: 34, weight: .regular))
                .foregroundStyle(Color.accentColor)
            Text("Allow \(request.clientName) to use OpenSkydive?")
                .font(.title3.weight(.semibold))
                .multilineTextAlignment(.center)
            VStack(spacing: 6) {
                Text("Pairing code").font(.callout).foregroundStyle(.secondary)
                Text(verbatim: spaced(request.code))
                    .font(.system(size: 34, weight: .semibold, design: .rounded).monospacedDigit())
                    .textSelection(.enabled)
            }
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.primary.opacity(0.06)))
            Text("Check that \(request.clientName) shows the same code. Allow only if you just started pairing there.")
                .font(.callout).foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Text("It can then open the command bar, hand over its sign-in and start tasks. Each step it starts waits for your approval in \(request.clientName). You can remove it in Settings › Connected Agents.")
                .font(.caption).foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if request.scopes.contains("mcp") {
                // MCP tool calls act at once: the per-step approval above does not cover them (docs/clients/pairing.md).
                Label("It also asked to use OpenSkydive over MCP. Steps it takes that way run without asking you.", systemImage: "exclamationmark.triangle")
                    .font(.caption).foregroundStyle(.orange)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 10) {
                Button { answer(true) } label: { Text("Allow").frame(maxWidth: .infinity) }
                    .controlSize(.large)
                Button { answer(false) } label: { Text("Deny").frame(maxWidth: .infinity) }
                    .controlSize(.large)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(24)
        .frame(width: 380)
    }

    private func spaced(_ code: String) -> String {
        code.count == 6 ? "\(code.prefix(3)) \(code.suffix(3))" : code
    }
}

@MainActor
final class PairWindow: NSObject, NSWindowDelegate {
    static let shared = PairWindow()
    private var window: NSWindow?
    private var current: PairedBar.PairRequest?
    private var answered = false

    func install() {
        PairedBar.shared.onPair = { [weak self] in self?.present($0) }
        PairedBar.shared.onPairClosed = { [weak self] id in if self?.current?.id == id { self?.close() } }
    }

    func present(_ request: PairedBar.PairRequest, activate: Bool = true, decide: Bool = true) {
        close()
        current = request
        answered = false
        let view = PairView(request: request) { [weak self] allow in self?.answer(allow, decide: decide) }
        let w = NSWindow(contentRect: .zero, styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: false)
        w.title = String(ui: "Pair an app")
        w.titlebarAppearsTransparent = true
        w.isReleasedWhenClosed = false
        w.level = .floating
        w.delegate = self
        w.contentView = NSHostingView(rootView: LocalizedRoot { view })
        w.setContentSize(w.contentView?.fittingSize ?? NSSize(width: 380, height: 420))
        w.center()
        window = w
        if activate { NSApp.activate(ignoringOtherApps: true) }
        w.makeKeyAndOrderFront(nil)
        if decide {
            let ttl = max(1, request.expires.timeIntervalSinceNow)
            DispatchQueue.main.asyncAfter(deadline: .now() + ttl) { [weak self] in if self?.current?.id == request.id { self?.close() } }
        }
    }

    private func answer(_ allow: Bool, decide: Bool) {
        guard let request = current, !answered else { return }
        answered = true
        if decide { Task { await PairedBar.shared.decide(request.id, allow: allow) } }
        close()
    }

    func windowWillClose(_ notification: Notification) {
        if let request = current, !answered {
            answered = true
            Task { await PairedBar.shared.decide(request.id, allow: false) }
        }
        current = nil
        window = nil
    }

    private func close() {
        answered = true
        window?.close()
        window = nil
        current = nil
    }
}
