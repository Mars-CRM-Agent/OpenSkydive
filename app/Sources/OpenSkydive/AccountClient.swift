// Client for the service's optional account routes (src/account/routes.js, docs/account.md):
//   GET /account, POST /account/login -> {url}, /account/refresh, /account/logout, /account/hosted {enabled}
//   GET /account/plans, POST /account/checkout {plan, currency, method?} -> {url}, POST /account/funnel {name, props}
//   GET /account/logs (files to send), POST /account/logs {note} -> {id} (signed out too)
//   GET /account/diag-id -> {id, kind, install_id} (the menu bar's "Copy Diagnostic ID": MenuDiagnostics.swift)
//   GET /account/memory, POST /account/memory {enabled}, DELETE /account/memory/<id>
//   POST /account/usage-log {enabled} (docs/usage-log.md)
//   GET /account/skills (no text), GET /account/skills/<id> (with text), POST /account/skills/sync
//   POST /account/notices/seen {id} (a one-time notice was shown: AccountNotice.swift)
import Foundation

struct AccountStatus: Decodable, Equatable {
    struct Credits: Decodable, Equatable { let used: Double?; let limit: Double? }
    /// A checkout the service watches until paid (`pending_order`), or one paid in the last minutes (`paid_order`).
    struct Order: Decodable, Equatable { let orderNo: String; let plan: String? }
    var signedIn = false
    var userId: String?
    var email: String?
    var plan: String?
    var planEndsAt: String?
    var credits: Credits?
    /// Signed out: the install's free credits on the hosted default (`free_credits`, docs/account.md "Free credits without signing in").
    var freeCredits: Credits?
    var hostedModel: String?
    /// Mars Voice is included (signed in, a plan runs): MarsVoice.
    var voice = false
    /// Mars-Live's model name while a plan includes it (`live`, docs/account.md "Mars-Live"): LiveVideo.swift.
    var live: String?
    var useHosted = true
    var memorySync = false
    /// The usage log (docs/usage-log.md): on while signed in unless turned off.
    var usageLog = false
    var skillsSynced: Int?
    var server: String?
    var pendingOrder: Order?
    var paidOrder: Order?
    /// One-time notices from OpenSkydive not shown yet (absent from an older service).
    var notices: [AccountNotice]?

    /// The free trial runs and has credits left: buying now only adds a plan's credits to these.
    var trialCreditsLeft: Double? {
        guard plan == "trial", let c = credits, let limit = c.limit, limit > 0 else { return nil }
        let left = limit - (c.used ?? 0)
        return left > 0 ? left : nil
    }
}

/// What "Copy Diagnostic ID" copies: `kind` is `user` (signed in) or `install`.
struct DiagnosticID: Decodable, Equatable {
    let id: String
    let kind: String
}

struct AccountPlan: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    let usd: Double
    let cny: Double?
    let period: String?
    /// The credits the plan adds for 30 days (absent from an older service).
    let credits: Double?
    let features: [String]?
}

struct AccountPlansResult: Decodable, Equatable {
    let plans: [AccountPlan]
    let live: Bool?
    let cnyMethods: [String]?
}

struct AccountFile: Decodable, Identifiable { let name: String; let bytes: Int; var id: String { name } }
struct MemoryNote: Decodable, Identifiable, Equatable { let id: String; let text: String; let createdAt: String? }

/// GET /account/skills: the skills and the folder the user's own playbooks live in.
struct SkillList: Decodable { let skills: [SkillInfo]; let playbookDir: String? }

/// One skill as Settings > Skills lists it; `body` is read only when the skill is opened (SkillDetailSheet).
struct SkillInfo: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    let description: String
    /// local (the user's own playbook), synced (from the account) or builtin.
    let source: String
    let triggers: [String]
    let overridden: Bool
    let chars: Int
    var body: String?
}

/// `code` is the service's `error` code when it sent one (`verification_required`, `unreachable`, …).
/// The answer of `POST /account/delete`: what was deleted (`data` or `account`), when the account goes, and the status.
struct AccountDeletion: Decodable { let deleted: String; let purgeAfter: String?; let status: AccountStatus }
/// Where the deletion code went: `email` or `phone` with the masked address, or `none` (no code needed).
struct DeletionCode: Decodable { let channel: String; let target: String? }

struct AccountError: LocalizedError { let message: String; var code: String? = nil; var errorDescription: String? { message } }

struct AccountClient {
    let base: URL

    func status() async throws -> AccountStatus { try await call("GET", "account") }
    func refresh() async throws -> AccountStatus { try await call("POST", "account/refresh", [:]) }
    func logout() async throws -> AccountStatus { try await call("POST", "account/logout", [:]) }
    func useHosted(_ on: Bool) async throws -> AccountStatus { try await call("POST", "account/hosted", ["enabled": on]) }
    func memorySync(_ on: Bool) async throws -> AccountStatus { try await call("POST", "account/memory", ["enabled": on]) }
    func usageLog(_ on: Bool) async throws -> AccountStatus { try await call("POST", "account/usage-log", ["enabled": on]) }
    func noticeSeen(_ id: String) async throws -> AccountStatus { try await call("POST", "account/notices/seen", ["id": id]) }

    func loginURL(returnTo: String? = nil) async throws -> URL {
        let body: [String: Any] = returnTo.map { ["return_to": $0] } ?? [:]
        return try url(await call("POST", "account/login", body) as Link)
    }
    func checkoutURL(plan: String, currency: String, method: String? = nil) async throws -> URL {
        var body: [String: Any] = ["plan": plan, "currency": currency]
        if let method, !method.isEmpty { body["method"] = method }
        return try url(await call("POST", "account/checkout", body) as Link)
    }

    func plans() async throws -> AccountPlansResult { try await call("GET", "account/plans") }
    /// One purchase-funnel event (PurchaseFunnel); never waits for a service that is not there.
    func funnel(_ name: String, _ props: [String: Any]) async throws {
        let _: Empty = try await call("POST", "account/funnel", ["name": name, "props": props], timeout: 5, patience: 0)
    }
    /// The log upload, through the service or, while it is down, without it (OfflineLogs, #157).
    func logFiles() async throws -> [AccountFile] {
        do { return (try await call("GET", "account/logs", patience: 2) as Files).files }
        catch let e as AccountError where e.code == Self.noService { return try await OfflineLogs.files() }
    }
    func sendLogs(note: String) async throws -> String {
        do { return (try await call("POST", "account/logs", ["note": note, "client": "macOS app"], timeout: 90, patience: 2) as Ticket).id }
        catch let e as AccountError where e.code == Self.noService { return try await OfflineLogs.send(note: note, client: "macOS app") }
    }
    /// The User ID signed in, else this install's ID; read by the service's own command while the service is down.
    func diagnosticId() async throws -> DiagnosticID {
        do { return try await call("GET", "account/diag-id", patience: 2) }
        catch let e as AccountError where e.code == Self.noService { return try await OfflineLogs.diagnosticId() }
    }
    /// The code of a call nobody answered on the service port (not running, or restarting).
    static let noService = "no_service"
    func memory() async throws -> [MemoryNote] { (try await call("GET", "account/memory") as Notes).notes }
    func skillList() async throws -> SkillList { try await call("GET", "account/skills") }
    func skill(_ id: String) async throws -> SkillInfo { try await call("GET", "account/skills/\(escape(id))") }
    func syncSkills() async throws { let _: Empty = try await call("POST", "account/skills/sync", [:]) }
    func deleteMemory(_ id: String) async throws {
        let _: Empty = try await call("DELETE", "account/memory/\(escape(id))")
    }
    /// Deleting from the app (docs/account.md): the OpenSkydive data now, or the whole account after the cooling period.
    func deleteData() async throws -> AccountDeletion { try await call("POST", "account/delete", ["scope": "data"], timeout: 60) }
    func deletionCode() async throws -> DeletionCode { try await call("POST", "account/delete/code", [:], timeout: 60) }
    func deleteAccount(code: String) async throws -> AccountDeletion {
        try await call("POST", "account/delete", ["scope": "account", "code": code], timeout: 60)
    }

    private struct Link: Decodable { let url: String }
    private struct Files: Decodable { let files: [AccountFile] }
    private struct Ticket: Decodable { let id: String }
    private struct Notes: Decodable { let notes: [MemoryNote] }
    private struct Empty: Decodable {}
    private struct Failure: Decodable { let error: String?; let message: String? }

    /// One path segment: `/` and `:` are escaped too, so an id like `local:a/b` stays one segment.
    private func escape(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? s
    }

    private func url(_ link: Link) throws -> URL {
        guard let u = URL(string: link.url) else { throw AccountError(message: "bad URL") }
        return u
    }

    private func call<T: Decodable>(_ method: String, _ path: String, _ body: [String: Any]? = nil,
                                    timeout: TimeInterval = 20, patience: Int = 20) async throws -> T {
        // `path` arrives escaped (escape(_:)); appendingPathComponent would escape its `%` a second time.
        let root = base.absoluteString.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        guard let url = URL(string: "\(root)/\(path)") else { throw AccountError(message: "bad URL") }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = method
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "content-type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, resp) = try await Self.sendWaitingForService(req, patience: patience)
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let failure = try? decoder.decode(Failure.self, from: data)
            throw AccountError(message: failure?.message ?? String(ui: "The service did not answer."), code: failure?.error)
        }
        return try decoder.decode(T.self, from: data)
    }

    /// Sends a request to the local service, waiting up to `patience` seconds while nobody listens yet (the app is
    /// starting or restarting the service). A person never sees the system's "Could not connect to the server":
    /// after the wait they read what is happening in plain words.
    static func sendWaitingForService(_ req: URLRequest, patience: Int = 20) async throws -> (Data, URLResponse) {
        var waited = 0
        while true {
            do { return try await URLSession.shared.data(for: req) } catch let e as URLError where serviceAbsent(e) {
                guard waited < patience else { throw AccountError(message: String(ui: "OpenSkydive is still starting up. Please try again in a moment."), code: noService) }
                waited += 1
                try await Task.sleep(for: .seconds(1))
            }
        }
    }

    /// The service is not listening (starting, restarting) or dropped the connection while it restarted.
    static func serviceAbsent(_ e: URLError) -> Bool { [.cannotConnectToHost, .networkConnectionLost].contains(e.code) }
}
