// Which agents have used the service, read from its log
// (OPENSKYDIVE_LOG_DIR/openskydive.log, default ~/.local/state/openskydive/openskydive.log; StateDir.swift).
// A request line reads "<ISO time> <pid> <client> <tool> <app> ok=<bool> <ms>ms".
import Foundation

struct AgentUsage: Identifiable {
    var id: String { client }
    var client: String
    var calls = 0
    var failures = 0
    var stopped = 0 // runs the user stopped; never part of `failures`
    var lastSeen = ""
    var lastCall = ""
    var unit = "calls"
}

enum ConnectedAgents {
    static var logURL: URL { StateDir.url.appendingPathComponent("openskydive.log") }

    /// Reads the last 2 MB of the log; most recent client first.
    static func load() -> [AgentUsage] {
        guard let h = try? FileHandle(forReadingFrom: logURL) else { return [] }
        defer { try? h.close() }
        let size = (try? h.seekToEnd()) ?? 0
        try? h.seek(toOffset: size > 2_000_000 ? size - 2_000_000 : 0)
        guard let data = try? h.readToEnd(), let text = String(data: data, encoding: .utf8) else { return [] }
        return parse(text)
    }

    static func parse(_ text: String) -> [AgentUsage] {
        var byClient: [String: AgentUsage] = [:]
        var builtInRuns: [String: String] = [:] // run id -> "error", "stopped" or "" (neither)
        var builtIn = AgentUsage(client: String(ui: "OpenSkydive command bar (built-in agent)"))
        for line in text.split(separator: "\n") {
            let s = String(line)
            let f = line.split(separator: " ", maxSplits: 6).map(String.init)
            // Built-in agent: "<time> <pid> agent <run id> <event> …"
            if f.count >= 5, f[2] == "agent" {
                if builtInRuns[f[3]] == nil { builtInRuns[f[3]] = "" }
                if f[4] == "status", f.count >= 6, ["error", "stopped"].contains(f[5]) { builtInRuns[f[3]] = f[5] }
                builtIn.lastSeen = f[0]
                continue
            }
            if f.count >= 5, f[2] == "mcp" {
                let methods = f[3].split(separator: ",").map(String.init)
                let isInit = methods.contains("initialize")
                let isList = methods.contains("tools/list")
                guard isInit || isList, let mcpClient = extractMcpClient(s, allowUnnamed: isInit) else { continue }
                var u = byClient[mcpClient] ?? AgentUsage(client: mcpClient, lastCall: String(ui: "Connected"))
                u.lastSeen = f[0]
                if u.calls == 0 { u.lastCall = String(ui: "Connected") }
                byClient[mcpClient] = u
                continue
            }
            guard f.count >= 6, ["observe", "act"].contains(f[3]) else { continue }
            let client = f[2] == "unknown" ? String(ui: "Unnamed MCP client") : f[2]
            var u = byClient[client] ?? AgentUsage(client: client)
            u.calls += 1
            if line.contains("ok=false") || f[4] == "error" { u.failures += 1 }
            u.lastSeen = f[0]
            u.lastCall = "\(f[3]) \(f[4])"
            byClient[client] = u
        }
        if !builtInRuns.isEmpty {
            builtIn.calls = builtInRuns.count
            builtIn.failures = builtInRuns.values.filter { $0 == "error" }.count
            builtIn.stopped = builtInRuns.values.filter { $0 == "stopped" }.count
            builtIn.lastCall = "run"
            builtIn.unit = "runs"
            byClient[builtIn.client] = builtIn
        }
        return byClient.values.sorted { $0.lastSeen > $1.lastSeen }
    }

    private static let genericUaPrefixes = ["node", "undici", "curl", "python", "axios", "got", "fetch", "mozilla"]

    private static func extractMcpClient(_ line: String, allowUnnamed: Bool) -> String? {
        if let token = extractFieldToken(line, marker: " client=") {
            let name = token.split(separator: "/", maxSplits: 1).first.map(String.init) ?? token
            if !name.isEmpty, name.lowercased() != "openskydive" { return name }
        }
        if let ua = extractFieldToken(line, marker: " ua="), ua != "-" {
            let low = ua.lowercased()
            if !genericUaPrefixes.contains(where: { low.hasPrefix($0) }) { return ua }
        }
        return allowUnnamed ? String(ui: "Unnamed MCP client") : nil
    }

    private static func extractFieldToken(_ line: String, marker: String) -> String? {
        guard let range = line.range(of: marker) else { return nil }
        let tail = line[range.upperBound...]
        let end = tail.firstIndex(where: { $0 == " " || $0 == "(" || $0 == "\r" }) ?? tail.endIndex
        let token = String(tail[..<end])
        return token.isEmpty ? nil : token
    }

    /// "2026-12-15T12:03:47.377Z" as a short local time.
    static func display(_ iso: String) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let d = f.date(from: iso) else { return iso }
        return d.formatted(date: .abbreviated, time: .shortened)
    }
}
