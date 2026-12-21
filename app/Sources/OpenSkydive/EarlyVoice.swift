// Early voice actions (src/agent/early.js): every partial text of a voice take goes to POST /agent/early, so an
// "open <app>" at its head starts while the user is still speaking. Each utterance has its own key (a new one
// after every utterance delivered), so the next sentence is a new command, not a change of mind. The final
// text of an utterance is posted and answered before the take is checked and sent, so a take that changed its
// mind has had its first action undone by then. A take discarded with Esc takes its action back.
import Foundation

extension AgentClient {
    /// The take's text so far, or `drop`. Returns the app the service opened for it, if any.
    @discardableResult
    func early(_ take: String, _ text: String?, drop: Bool = false, timeout: TimeInterval = 3) async -> String? {
        var body: [String: Any] = ["take": take, "drop": drop]
        if let text { body["text"] = text }
        guard let (status, json) = try? await post("agent/early", body, timeout: timeout), (200..<300).contains(status) else { return nil }
        return json["app"] as? String
    }
}

@MainActor
final class EarlyVoice {
    /// A partial longer than this no longer changes the head of the take.
    private static let headChars = 80
    private var take = UUID().uuidString
    private var segment = 0
    private var sent = ""
    private var pending: String?
    private var posting: Task<Void, Never>?

    private var key: String { "\(take)-\(segment)" }

    func newTake() {
        take = UUID().uuidString
        segment = 0
        sent = ""
        pending = nil
    }

    /// A partial: posted when it changed; while a post is out, only the newest waits.
    func heard(_ text: String, client: AgentClient) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.count <= Self.headChars, text != sent else { return }
        if posting != nil { pending = text; return }
        post(text, client: client)
    }

    private func post(_ text: String, client: AgentClient) {
        sent = text
        let key = key
        posting = Task {
            await client.early(key, text)
            posting = nil
            if let next = pending { pending = nil; if next != sent { post(next, client: client) } }
        }
    }

    /// The utterance is over: returns the call that posts its final text, to await before it is checked and
    /// sent; the next utterance gets a new key.
    func settle(_ text: String, client: AgentClient) -> @MainActor () async -> Void {
        let key = key, before = posting
        segment += 1
        sent = ""
        pending = nil
        return { await before?.value; await client.early(key, text) }
    }

    /// The take was discarded: its action is taken back.
    func drop(client: AgentClient) {
        let key = key, before = posting
        pending = nil
        Task { await before?.value; await client.early(key, nil, drop: true) }
    }
}
