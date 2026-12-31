// Settings > Account: the optional MarsDataAI account (docs/account.md). Sign-in happens on the
// website in the default browser; this page waits for the service to report it, then shows the
// plan, the hosted-model switch, log upload and long-term memory. Signed out, nothing else changes.
import SwiftUI

@MainActor
final class AccountModel: ObservableObject {
    @Published var status = AccountStatus() { didSet { MarsVoice.shared.update(status) } }
    @Published var error: String?
    @Published var waiting = false
    @Published var notes: [MemoryNote] = []
    @Published var watchingPayment = false
    /// The first status has arrived: until then the sidebar does not dim the account-only panes.
    @Published var loaded = false
    let client: AccountClient

    init(base: URL) { client = AccountClient(base: base) }

    func load() async {
        do { status = try await client.status(); error = nil } catch { self.error = error.localizedDescription }
        loaded = true
        if status.signedIn {
            if let s = try? await client.refresh() { status = s }
            if status.memorySync { notes = (try? await client.memory()) ?? [] }
        }
        if status.pendingOrder != nil { await watchPayment() }
    }

    func signIn() async {
        // Signed out may only mean the first read came while the service was starting (SignInGate).
        if let s = await SignInGate.signedIn({ try await client.status() }, { $0.signedIn }) {
            status = (try? await client.refresh()) ?? s
            error = nil
            if status.memorySync { notes = (try? await client.memory()) ?? [] }
            return
        }
        do {
            NSWorkspace.shared.open(try await client.loginURL())
            waiting = true
            defer { waiting = false }
            // The browser returns to the service; poll until it reports the account (10 minutes at most).
            for _ in 0..<300 where waiting {
                try await Task.sleep(for: .seconds(2))
                if let s = try? await client.status(), s.signedIn { status = s; error = nil; notes = (try? await client.memory()) ?? []; return }
            }
        } catch { self.error = error.localizedDescription }
    }

    /// After a checkout: the service polls the order and switches the plan on once paid; this follows its status every
    /// 2 s while an order is pending (65 minutes at most, as long as the service watches), with no Refresh to press.
    func watchPayment() async {
        guard !watchingPayment else { return }
        watchingPayment = true
        defer { watchingPayment = false }
        for _ in 0..<1950 {
            guard let s = try? await client.status() else { break }
            status = s
            if s.pendingOrder == nil { return }
            try? await Task.sleep(for: .seconds(2))
        }
    }

    func run(_ op: () async throws -> AccountStatus) async {
        do { status = try await op(); error = nil } catch { self.error = error.localizedDescription }
    }
}

struct AccountSettings: View {
    @ObservedObject var model: AccountModel
    @State private var showPlans = false
    @State private var showLogs = false
    @State private var showDelete = false

    var body: some View {
        SettingsPage(pane: .account) {
            if model.status.signedIn { signedIn } else { signedOut }
            if let e = model.error {
                Section { Text(e).foregroundStyle(.orange).font(.caption) }
            }
        }
        .sheet(isPresented: $showPlans) { AccountPlansSheet(model: model) }
        .sheet(isPresented: $showLogs) { AccountLogsSheet(client: model.client) }
        .sheet(isPresented: $showDelete) { AccountDeleteSheet(model: model) }
    }

    private func openPlans() {
        PurchaseFunnel.plansOpened(model.client, from: .settings)
        showPlans = true
    }

    @ViewBuilder private var signedOut: some View {
        Section {
            Text("Sign in to use hosted models, send logs to support, and unlock skills and long-term memory that sync across Macs. Signing in is optional: everything else on this Mac keeps working without it.")
                .fixedSize(horizontal: false, vertical: true)
            Label("New accounts get 2,000 free credits for the hosted models, for 30 days. No payment needed.", systemImage: "gift")
                .font(.callout.weight(.medium)).foregroundStyle(.tint)
            HStack {
                Button(model.waiting ? String(ui: "Waiting for the browser…") : String(ui: "Sign in and start free trial")) {
                    Task { await model.signIn() }
                }
                .buttonStyle(.borderedProminent)
                .disabled(model.waiting)
                if model.waiting { Button("Cancel") { model.waiting = false } }
                Spacer()
                Button("See plans") { openPlans() }
            }
        } footer: {
            Text("Uses your MarsDataAI account. OpenSkydive keeps only a device token, which signing out revokes.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    @ViewBuilder private var signedIn: some View {
        Section("Account") {
            LabeledContent("Signed in as", value: model.status.email ?? "—")
            LabeledContent("Plan", value: planLabel)
            if let o = model.status.pendingOrder {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(String(ui: "Waiting for your \(planName(o.plan)) payment. The plan switches on by itself once it is paid."))
                        .font(.callout).foregroundStyle(.secondary)
                }
            } else if let o = model.status.paidOrder {
                Label(String(ui: "Payment received: \(planName(o.plan)) is active."), systemImage: "checkmark.circle.fill")
                    .font(.callout).foregroundStyle(.green)
            }
            if let c = model.status.credits, let used = c.used, let limit = c.limit, limit > 0 {
                LabeledContent("Usage this month") {
                    ProgressView(value: min(used / limit, 1)).frame(width: 160)
                }
                LabeledContent("Credits left", value: String(ui: "\(creditCount(max(limit - used, 0))) of \(creditCount(limit))"))
            }
            HStack {
                Button(model.status.plan == nil || model.status.plan == "trial" ? String(ui: "Choose a plan") : String(ui: "Change plan")) { openPlans() }
                Button("Refresh") { Task { await model.run { try await model.client.refresh() } } }
                Spacer()
                Button("Sign out", role: .destructive) { Task { await model.run { try await model.client.logout() } } }
            }
        }
        if model.status.hostedModel != nil {
            Section {
                Toggle("Use the hosted model for the agent", isOn: Binding(
                    get: { model.status.useHosted },
                    set: { on in Task { await model.run { try await model.client.useHosted(on) } } }))
            } footer: {
                Text("On: tasks run on OpenSkydive's hosted model and count against your plan. Off: the planner set in Model is used.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        AccountSupportSection(model: model, showLogs: $showLogs)
        Section {
            PaneLinkRow(pane: .skills, detail: String(ui: "\(model.status.skillsSynced ?? 0) synced from your account"))
            PaneLinkRow(pane: .memory, detail: model.status.memorySync ? String(ui: "On") : String(ui: "Off"))
        } header: {
            Text("Skills and memory")
        }
        Section {
            HStack {
                Text("Delete your OpenSkydive data, or your whole account.").foregroundStyle(.secondary)
                Spacer()
                Button("Delete data or account…", role: .destructive) { showDelete = true }
            }
        }
    }

    private func planName(_ id: String?) -> String { id?.capitalized ?? String(ui: "plan") }

    private var planLabel: String {
        guard let p = model.status.plan else { return String(ui: "No plan") }
        // The free trial and every plan (docs/account.md) end; a plan is a one-time 30-day purchase and never renews.
        if p == "trial" {
            guard let end = model.status.planEndsAt?.prefix(10) else { return String(ui: "Free trial") }
            return String(ui: "Free trial, ends \(String(end))")
        }
        guard let end = model.status.planEndsAt?.prefix(10) else { return p.capitalized }
        return String(ui: "\(p.capitalized), ends \(String(end))")
    }
}
