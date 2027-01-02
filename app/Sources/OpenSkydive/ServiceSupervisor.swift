// Finds or hosts the OpenSkydive JS service (`node bin/openskydive.js serve`).
// A service that already answers /health (for example a LaunchAgent) is used as is. Only when none
// answers after a patient probe does the app start its own child, so it never races a service that
// is merely restarting for the port. The child runs under the app, so macOS attributes its screen
// recording and accessibility use to OpenSkydive.app. On a development host UserDefaults
// "serviceHome" (a checkout) makes the child run that checkout's service instead of the bundled copy:
//   defaults write fun.brezza.openskydive.app serviceHome /path/to/OpenSkydive
// Restart the child by sending its node process SIGTERM (`openskydive restart`); the app starts it again.
import Foundation

struct ServiceHealth: Decodable, Equatable {
    var name: String
    var version: String?
    var started: String?
    var provider: String?
    var model: String?
    var models: ModelStatus?
    var decider: DeciderStatus?
    var pid: Int?
    var host: ServiceHost? // ServiceOrphan.swift (#224)
    var agent: ServiceAgent?
    var lanes: ServiceLanes?
}

@MainActor
final class ServiceSupervisor: ObservableObject {
    enum Mode: Equatable { case probing, external, owned, starting, down(String) }

    @Published private(set) var mode: Mode = .probing
    @Published private(set) var health: ServiceHealth?
    let port = AppSettings.shared.servicePort
    var baseURL: URL { URL(string: "http://127.0.0.1:\(port)")! }

    private var child: Process?
    private var stopping = false
    private var failures = 0
    private var restartDelay: Double = 2
    private var becameHealthy = false
    private var retryTask: Task<Void, Never>?
    var checkedLegacyOrphan = false
    /// Where the current child began writing service.log: its exit reason is looked for after this (ServiceRecovery).
    var logStart: UInt64 = 0

    /// "Service: running (hosted by the app) · Mars-2.0 Flare", for the menu bar menu.
    var summary: String { String(ui: "Service: \(status)") }

    /// The model the command bar actually runs (hosted/live/MCP/local), matching the agent capsule.
    var displayModel: String {
        if let m = health?.models?.agent?.model, !m.isEmpty { return m }
        if let p = health?.models?.agent?.provider, !p.isEmpty { return p }
        return health?.model ?? ""
    }

    /// The state without the "Service:" label, for places that already say what it is about.
    var status: String {
        switch mode {
        case .probing: return String(ui: "starting…")
        case .starting: return String(ui: "starting…")
        case .external: return String(ui: "running (managed outside the app) · \(displayModel)")
        case .owned: return String(ui: "running (hosted by the app) · \(displayModel)")
        case .down(let why): return String(ui: "not running · \(why)")
        }
    }

    func start() {
        // Stop any nested helper surviving from before a Quit & Reopen so it re-reads TCC grants on next use.
        Self.stopNestedHelper()
        Task { await locateOrSpawn() }
        Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.tick() }
        }
    }

    // MARK: Probing

    func probe() async -> ServiceHealth? { (await probeAnswer()).health }

    /// /health, and whether the port refused the connection outright (nobody listens there).
    private func probeAnswer() async -> (health: ServiceHealth?, refused: Bool) {
        var req = URLRequest(url: baseURL.appendingPathComponent("health"), timeoutInterval: 1.5)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200,
                  let h = try? JSONDecoder().decode(ServiceHealth.self, from: data), h.name == "openskydive" else { return (nil, false) }
            return (h, false)
        } catch {
            return (nil, (error as? URLError)?.code == .cannotConnectToHost)
        }
    }

    /// Probes before deciding nobody serves the port: a service that is merely restarting gets ~8 s, but a port that
    /// refuses twice in a row has no listener at all, so the app starts its own service at once (a fresh install
    /// shows "starting…" for a second, not eight).
    private func locateOrSpawn() async {
        mode = .probing
        var refusals = 0
        for _ in 0..<10 {
            let answer = await probeAnswer()
            if let h = answer.health {
                if await replaceOrphan(h) { break } // its host app is gone (ServiceOrphan.swift)
                health = h; mode = child == nil ? .external : .owned; return
            }
            refusals = answer.refused ? refusals + 1 : 0
            if refusals >= 2 { break }
            try? await Task.sleep(nanoseconds: 800_000_000)
        }
        spawn()
    }

    private func tick() async {
        guard mode != .probing, mode != .starting else { return }
        if let h = await probe() {
            if mode == .external, await replaceOrphan(h) { spawn(); return }
            health = h
            failures = 0
            mode = child == nil ? .external : .owned
            return
        }
        failures += 1
        if failures >= 2 { health = nil }
        // An external service that stays silent for ~20 s is gone; take over unless a crash back-off retry is pending.
        if child == nil, retryTask == nil, failures >= 7 { failures = 0; await locateOrSpawn() }
    }

    // MARK: Owned child

    private func spawn() {
        guard child == nil else { return }
        guard let node = Self.nodeBinary(), let script = Self.serviceScript() else {
            mode = .down(String(ui: "Node.js or the service files were not found"))
            return
        }
        let p = Process()
        p.executableURL = node
        p.arguments = [script.path, "serve", "--port", String(port)]
        p.currentDirectoryURL = script.deletingLastPathComponent().deletingLastPathComponent()
        var env = ProcessInfo.processInfo.environment
        env["OPENSKYDIVE_PORT"] = String(port)
        ModelKeys.add(to: &env, config: ConfigFile.defaultURL) // keys pasted in Settings > Model (Keychain)
        p.environment = env
        let log = Self.logFile()
        logStart = log?.offsetInFile ?? 0
        p.standardOutput = log
        p.standardError = log
        p.terminationHandler = { [weak self] proc in
            Task { @MainActor in self?.childExited(proc) }
        }
        do {
            retryTask?.cancel()
            retryTask = nil
            becameHealthy = false
            try p.run()
            child = p
            mode = .starting
            Task {
                for _ in 0..<20 {
                    try? await Task.sleep(nanoseconds: 500_000_000)
                    if let h = await probe() { health = h; mode = .owned; becameHealthy = true; restartDelay = 2; return }
                }
                if child != nil { mode = .down(String(ui: "started, but /health does not answer")) }
            }
        } catch {
            mode = .down(String(ui: "could not start: \(error.localizedDescription)"))
            scheduleRetry(status: 1)
        }
    }

    /// A process stopped by restartOwnedService reports its exit after the new child started: only the
    /// current child's exit counts, or the app would forget the service it just started (Save and restart
    /// service greyed out after one restart).
    private func childExited(_ proc: Process) {
        guard proc === child else { return }
        let status = proc.terminationStatus
        child = nil
        guard !stopping else { return }
        mode = .down(exitReason(status))
        if status == Self.portInUse, moveToFreePort() { return }
        scheduleRetry(status: status)
    }

    /// Schedules a single pending restart with exponential back-off (2 -> 4 -> ... -> 60 s) so a startup crash
    /// never multiplies concurrent retry timers. Only a clean exit after the service became healthy restarts in 0.3 s.
    private func scheduleRetry(status: Int32) {
        retryTask?.cancel()
        let clean = status == 0 && becameHealthy
        let delay: Double
        if clean {
            delay = 0.3
        } else {
            delay = restartDelay
            restartDelay = min(restartDelay * 2, 60)
        }
        retryTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1e9))
            guard !Task.isCancelled, let self else { return }
            self.retryTask = nil
            if clean {
                if await self.probe() == nil { self.spawn() } else { await self.locateOrSpawn() }
            } else {
                await self.locateOrSpawn()
            }
        }
    }

    var ownsService: Bool { child != nil }

    /// SIGTERM, never SIGKILL: the service drops its app bindings (js_reset) on the way out.
    func stopOwnedService() {
        retryTask?.cancel()
        retryTask = nil
        becameHealthy = false
        Self.stopNestedHelper()
        guard let p = child else { return }
        stopping = true
        p.terminate()
        let deadline = Date().addingTimeInterval(3)
        while p.isRunning && Date() < deadline { usleep(50_000) }
        child = nil
        stopping = false
    }

    /// Stops any bundled OpenSkydiveNative.app helper launched from this app bundle so a quit or
    /// macOS Quit & Reopen never leaves a pre-grant helper caching `screenRecording == false`.
    static func stopNestedHelper() {
        let helper = Bundle.main.bundleURL
            .appendingPathComponent("Contents/Helpers/OpenSkydiveNative.app/Contents/MacOS/OSDNative").path
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/pkill")
        p.arguments = ["-TERM", "-f", "^\(helper)"]
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try? p.run()
        p.waitUntilExit()
    }

    /// Also after the service exited (#157): starts it now, skipping any back-off delay a crash left.
    func restartOwnedService() {
        stopOwnedService()
        restartDelay = 2
        failures = 0
        spawn()
    }

    /// Switches the command bar's decider or planner provider live via POST /agent/decider.
    func setDecider(_ body: [String: Any]) async {
        var req = URLRequest(url: baseURL.appendingPathComponent("agent/decider"), timeoutInterval: 3)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        _ = try? await URLSession.shared.data(for: req)
        if let h = await probe() { health = h }
    }

    // MARK: Locations

    static func nodeBinary() -> URL? {
        let fm = FileManager.default
        var candidates: [String] = []
        if let env = ProcessInfo.processInfo.environment["OPENSKYDIVE_NODE"] { candidates.append(env) }
        if let res = Bundle.main.resourceURL { candidates.append(res.appendingPathComponent("runtime/node").path) }
        let home = fm.homeDirectoryForCurrentUser.path
        candidates += ["/opt/homebrew/bin/node", "/usr/local/bin/node", "\(home)/.local/bin/node", "\(home)/.volta/bin/node"]
        return candidates.first { fm.isExecutableFile(atPath: $0) }.map(URL.init(fileURLWithPath:))
    }

    static func serviceScript() -> URL? {
        let fm = FileManager.default
        var candidates: [URL] = []
        if let env = ProcessInfo.processInfo.environment["OPENSKYDIVE_HOME"] {
            candidates.append(URL(fileURLWithPath: env).appendingPathComponent("bin/openskydive.js"))
        }
        if let home = UserDefaults.standard.string(forKey: "serviceHome"), !home.isEmpty {
            candidates.append(URL(fileURLWithPath: (home as NSString).expandingTildeInPath).appendingPathComponent("bin/openskydive.js"))
        }
        if let res = Bundle.main.resourceURL { candidates.append(res.appendingPathComponent("service/bin/openskydive.js")) }
        return candidates.first { fm.fileExists(atPath: $0.path) }
    }

    static func logFile() -> FileHandle? {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/OpenSkydive")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("service.log")
        if !FileManager.default.fileExists(atPath: url.path) { FileManager.default.createFile(atPath: url.path, contents: nil) }
        let h = try? FileHandle(forWritingTo: url)
        h?.seekToEndOfFile()
        return h
    }
}
