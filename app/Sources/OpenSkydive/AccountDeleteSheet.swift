// Settings > Account > "Delete data or account…" (docs/account.md "Deleting your data or your account"). Two levels:
// the OpenSkydive data at once, or the whole account after a 7-day cooling period with a code sent to its email or
// phone. Both need the "cannot be undone" box and a second confirmation; a success signs this Mac out.
import SwiftUI

enum DeletionScope: String, CaseIterable, Identifiable { case data, account; var id: String { rawValue } }

struct AccountDeleteSheet: View {
    @ObservedObject var model: AccountModel
    @Environment(\.dismiss) private var dismiss
    @State private var scope: DeletionScope = .data
    @State private var understood = false
    @State private var code = ""
    @State private var sentTo: DeletionCode?
    @State private var busy = false
    @State private var confirming = false
    @State private var failure: String?
    @State private var done: AccountDeletion?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Delete data or account").font(.title2.bold())
            if let done { result(done) } else { form }
        }
        .padding(24)
        .frame(width: 520)
        .alert(scope == .data ? String(ui: "Delete your OpenSkydive data?") : String(ui: "Delete your account?"), isPresented: $confirming) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) { Task { await delete() } }
        } message: {
            Text(scope == .data ? String(ui: "Every device is signed out and your memory, skills, logs and usage history are deleted now. This cannot be undone.")
                 : String(ui: "Every device is signed out now and your account is deleted in 7 days. Sign in again before then to keep it."))
        }
    }

    @ViewBuilder private var form: some View {
        Picker("Delete", selection: $scope) {
            ForEach(DeletionScope.allCases) { s in
                VStack(alignment: .leading, spacing: 2) {
                    Text(title(s)).font(.body.weight(.semibold))
                    Text(detail(s)).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                .padding(.vertical, 4).tag(s)
            }
        }
        .pickerStyle(.radioGroup).labelsHidden()
        .onChange(of: scope) { failure = nil; understood = false }
        Toggle("I understand this cannot be undone.", isOn: $understood)
        if scope == .account, let sent = sentTo, sent.channel != "none" {
            Text(String(ui: "We sent a code to \(sent.target ?? "")."))
                .font(.callout).foregroundStyle(.secondary)
            HStack {
                TextField("Code", text: $code).textFieldStyle(.roundedBorder).frame(width: 160)
                Button("Send a new code") { sentTo = nil; code = ""; Task { await next() } }.buttonStyle(.link).disabled(busy)
            }
        }
        if let failure { Text(failure).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true) }
        HStack {
            Spacer()
            Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
            Button(actionLabel, role: .destructive) { Task { await next() } }
                .buttonStyle(.borderedProminent).tint(.red)
                .disabled(busy || !understood || (needsCode && code.trimmingCharacters(in: .whitespaces).isEmpty))
        }
    }

    @ViewBuilder private func result(_ done: AccountDeletion) -> some View {
        if done.deleted == "account" {
            Label(String(ui: "Your account will be deleted on \(String((done.purgeAfter ?? "").prefix(10))). Every device is signed out."), systemImage: "clock")
            Text("Changed your mind? Sign in again before then and your account stays.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        } else {
            Label("Your OpenSkydive data was deleted. Every device is signed out.", systemImage: "checkmark.circle.fill")
            Text("Your account, purchases, plan and credits stay. Sign in again any time.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
        HStack { Spacer(); Button("Close") { dismiss() }.keyboardShortcut(.defaultAction) }
    }

    private var needsCode: Bool { scope == .account && sentTo.map { $0.channel != "none" } == true }
    private var actionLabel: String {
        if busy { return String(ui: "Working…") }
        if scope == .account && sentTo == nil { return String(ui: "Send code") }
        return String(ui: "Delete…")
    }

    private func title(_ s: DeletionScope) -> String {
        s == .data ? String(ui: "Delete my OpenSkydive data") : String(ui: "Delete my account")
    }

    private func detail(_ s: DeletionScope) -> String {
        s == .data
            ? String(ui: "Now: signs out every device and deletes your memory, skills, uploaded logs and usage history. Your account, purchases, plan and credits stay.")
            : String(ui: "Deletes your account and everything in it, unused credits included, after 7 days. Orders stay only as anonymous billing records. Every device is signed out now. A code goes to your email or phone first.")
    }

    /// The account level asks for the code first; then (and for the data level at once) the second confirmation.
    private func next() async {
        failure = nil
        if scope == .account && sentTo == nil {
            busy = true
            defer { busy = false }
            do { sentTo = try await model.client.deletionCode() } catch { failure = message(error) }
            return
        }
        confirming = true
    }

    private func delete() async {
        busy = true
        defer { busy = false }
        do {
            let r = scope == .data ? try await model.client.deleteData() : try await model.client.deleteAccount(code: code.trimmingCharacters(in: .whitespaces))
            model.status = r.status
            model.notes = []
            done = r
        } catch { failure = message(error) }
    }

    /// The service's refusal in the interface language for the codes a user can act on, else its own words.
    private func message(_ error: Error) -> String {
        switch (error as? AccountError)?.code {
        case "verification_required": return String(ui: "Enter the code we sent you.")
        case "otp_expired", "invalid_credentials", "auth_identity_mismatch": return String(ui: "The code is wrong or expired. Send a new one.")
        case "unreachable": return String(ui: "Could not reach OpenSkydive. Check your network and try again.")
        default: return error.localizedDescription
        }
    }
}
