// Floating authorization dialog for consentable high-risk apps (e.g. Codex).
// Only real user clicks in this window can approve a request ("Allow Once" or "Allow Always");
// voice transcripts, keyboard Return/Space defaults and OpenSkydive's own executor cannot approve it.
import AppKit
import SwiftUI

@MainActor
final class HighRiskConsentCenter: NSObject, NSWindowDelegate {
    static let shared = HighRiskConsentCenter()
    static let grantsChanged = Notification.Name("OpenSkydiveHighRiskGrantsChanged")

    private var baseURL: URL?
    private var streamTask: Task<Void, Never>?
    private var panel: NSPanel?
    private var current: HighRiskConsent?

    func start(base: URL) {
        baseURL = base
        streamTask?.cancel()
        let client = ConsentClient(base: base)
        streamTask = Task { [weak self] in
            for await event in client.events() {
                self?.handle(event)
            }
        }
    }

    func preview() {
        let sample = HighRiskConsent(
            id: "preview",
            runID: nil,
            appID: "com.openai.codex",
            appName: "Codex",
            riskKind: "sensitive",
            text: "",
            detail: "",
            expiresIn: 60
        )
        present(sample, activate: false)
    }

    private func handle(_ event: ConsentEvent) {
        switch event {
        case .askedHighRisk(let consent):
            guard current?.id != consent.id else { return }
            present(consent, activate: false)
        case .asked:
            break
        case .closed(let id, _):
            guard let open = current, id.isEmpty || open.id == id else { return }
            dismiss()
        }
    }

    private func present(_ consent: HighRiskConsent, activate: Bool) {
        current = consent
        let view = LocalizedRoot {
            HighRiskConsentView(consent: consent) { [weak self] decision in
                self?.decide(decision)
            }
        }
        let host = NSHostingView(rootView: view)
        host.setFrameSize(NSSize(width: 440, height: 242))
        if let p = panel {
            p.contentView = host
            p.setContentSize(NSSize(width: 440, height: 242))
        } else {
            let p = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 440, height: 242),
                styleMask: [.titled, .closable, .fullSizeContentView, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            p.title = String(ui: "App Control Request")
            p.titleVisibility = .hidden
            p.titlebarAppearsTransparent = true
            p.isMovableByWindowBackground = true
            p.isFloatingPanel = true
            p.becomesKeyOnlyIfNeeded = true
            p.level = .floating
            p.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
            p.isReleasedWhenClosed = false
            p.delegate = self
            p.contentView = host
            panel = p
        }
        panel?.center()
        panel?.orderFrontRegardless()
    }

    private func decide(_ decision: String, reason: String? = nil) {
        guard let open = current else { return }
        current = nil
        panel?.orderOut(nil)
        guard open.id != "preview", let base = baseURL else { return }
        let client = ConsentClient(base: base)
        Task {
            await client.answer(open.id, decision: decision, reason: reason)
            if decision == "always" {
                NotificationCenter.default.post(name: Self.grantsChanged, object: nil)
            }
        }
    }

    private func dismiss() {
        current = nil
        panel?.orderOut(nil)
    }

    func windowWillClose(_ notification: Notification) {
        if current != nil { decide("deny", reason: "closed") }
    }
}

private struct HighRiskConsentView: View {
    private static let brandOrange = Color(red: 1.0, green: 0x7A / 255.0, blue: 0x2F / 255.0)
    let consent: HighRiskConsent
    let decide: (String) -> Void

    private var appIcon: NSImage? {
        guard !consent.appID.isEmpty,
              let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: consent.appID) else { return nil }
        return NSWorkspace.shared.icon(forFile: url.path)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 14) {
                ZStack(alignment: .bottomTrailing) {
                    if let icon = appIcon {
                        Image(nsImage: icon).resizable().frame(width: 48, height: 48)
                    } else {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(Color.orange.opacity(0.16))
                            .frame(width: 48, height: 48)
                            .overlay(Image(systemName: "exclamationmark.shield.fill").font(.system(size: 24)).foregroundStyle(.orange))
                    }
                    Image(systemName: "hand.raised.fill")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(4)
                        .background(Circle().fill(Color.orange))
                        .offset(x: 4, y: 4)
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(String(format: String(ui: "Allow OpenSkydive to control %@?"), consent.appName))
                        .font(.system(size: 16, weight: .semibold))
                        .fixedSize(horizontal: false, vertical: true)
                    Text(String(format: String(ui: "%@ is a sensitive high-risk app. If you allow this, OpenSkydive can click, type and send shortcuts in %@. You can revoke permanent access anytime in Settings › Permissions."), consent.appName, consent.appName))
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if !consent.appID.isEmpty {
                        Text(verbatim: consent.appID)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(.tertiary)
                            .padding(.top, 2)
                    }
                }
            }
            HStack(spacing: 10) {
                Button { decide("deny") } label: {
                    Text("Don't Allow").lineLimit(1).minimumScaleFactor(0.85).frame(maxWidth: .infinity)
                }
                .controlSize(.large)
                .keyboardShortcut(.cancelAction)
                .accessibilityIdentifier("highRiskDeny")

                Button { decide("once") } label: {
                    Text("Allow Once").lineLimit(1).minimumScaleFactor(0.85).frame(maxWidth: .infinity)
                }
                .controlSize(.large)
                .accessibilityIdentifier("highRiskAllowOnce")

                Button { decide("always") } label: {
                    Text("Allow Always").lineLimit(1).minimumScaleFactor(0.85).frame(maxWidth: .infinity)
                }
                .controlSize(.large)
                .background(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(Self.brandOrange.opacity(0.10))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .strokeBorder(Self.brandOrange, lineWidth: 1.5)
                        .allowsHitTesting(false)
                )
                .overlay(alignment: .topTrailing) {
                    Text("Recommended")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1.5)
                        .background(Capsule().fill(Self.brandOrange))
                        .offset(x: -6, y: -9)
                        .allowsHitTesting(false)
                }
                .accessibilityIdentifier("highRiskAllowAlways")
            }
            .padding(.top, 4)
            Text("Allow Once applies to the current task only. Password managers, terminals and iPhone Mirroring are never controlled.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 22)
        .padding(.top, 26)
        .padding(.bottom, 18)
        .frame(width: 440, height: 242, alignment: .top)
    }
}
