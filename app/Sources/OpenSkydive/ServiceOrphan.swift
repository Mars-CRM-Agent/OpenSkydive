// A service whose host app is gone (#224). The app starts the service as its child; when the app dies
// without stopping it (a crash, a force quit, an installer's kill) the service is reparented to launchd,
// keeps answering /health and /mcp, and has lost the app's Accessibility and Screen Recording grants.
// Before this fix the next app launch adopted it as "managed outside the app" for good. Now the app
// replaces such a service, once it is idle (no command-bar run, no request running or waiting):
//   - a service that reports it (/health host.gone, src/host.js), or
//   - an older service without that field, only when it is older than this app and ps shows an
//     OpenSkydive app's bundled node reparented to launchd (ppid 1); at most once per app run.
// A service started any other way (a terminal, a test, a LaunchAgent with its own node) is never touched.
import Darwin
import Foundation

struct ServiceHost: Decodable, Equatable {
    var pid: Int
    var app: String?
    var gone: Bool
}

struct ServiceAgent: Decodable, Equatable {
    var active_run: String?
}

struct ServiceLanes: Decodable, Equatable {
    struct Row: Decodable, Equatable { var lane: String? }
    var running: [Row]
    var waiting: [Row]
}

extension ServiceHealth {
    var idle: Bool {
        agent?.active_run == nil && (lanes?.running.isEmpty ?? true) && (lanes?.waiting.isEmpty ?? true)
    }
}

extension ServiceSupervisor {
    /// Stops an orphaned service that is idle and waits for its process to exit; true when the app may start
    /// its own service now.
    func replaceOrphan(_ h: ServiceHealth) async -> Bool {
        guard !ownsService, h.idle, let pid = orphanPid(h) else { return false }
        NSLog("OpenSkydive: service pid \(pid) (version \(h.version ?? "?")) lost its host app; replacing it")
        guard kill(pid_t(pid), SIGTERM) == 0 else { return false }
        for _ in 0..<25 {
            try? await Task.sleep(nanoseconds: 200_000_000)
            if kill(pid_t(pid), 0) != 0 { return true } // gone; the new service binds with SO_REUSEADDR
        }
        NSLog("OpenSkydive: service pid \(pid) did not stop within 5 s; keeping it")
        return false
    }

    private func orphanPid(_ h: ServiceHealth) -> Int? {
        if let host = h.host { return host.gone ? h.pid.flatMap { $0 > 1 ? $0 : nil } : nil }
        guard !checkedLegacyOrphan, let v = h.version, Self.older(v, than: UpdateCheck.current) else { return nil }
        checkedLegacyOrphan = true
        guard let pid = Self.listenerPid(port), let pe = Self.parentAndExe(pid),
              pe.0 == 1, pe.1.hasSuffix(".app/Contents/Resources/runtime/node") else { return nil }
        return pid
    }

    nonisolated static func older(_ a: String, than b: String) -> Bool {
        let x = a.split(separator: ".").map { Int($0) ?? 0 }, y = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(x.count, y.count) {
            let p = i < x.count ? x[i] : 0, q = i < y.count ? y[i] : 0
            if p != q { return p < q }
        }
        return false
    }

    nonisolated static func listenerPid(_ port: Int) -> Int? {
        run("/usr/sbin/lsof", ["-nP", "-t", "-iTCP:\(port)", "-sTCP:LISTEN"]).split(separator: "\n").first.flatMap { Int($0) }
    }

    nonisolated static func parentAndExe(_ pid: Int) -> (Int, String)? {
        let out = run("/bin/ps", ["-o", "ppid=,comm=", "-p", String(pid)]).trimmingCharacters(in: .whitespacesAndNewlines)
        guard let sp = out.firstIndex(of: " "), let ppid = Int(out[..<sp]) else { return nil }
        return (ppid, out[sp...].trimmingCharacters(in: .whitespaces))
    }

    private nonisolated static func run(_ exe: String, _ args: [String]) -> String {
        let p = Process(), pipe = Pipe()
        p.executableURL = URL(fileURLWithPath: exe)
        p.arguments = args
        p.standardOutput = pipe
        p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return "" }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return String(data: data, encoding: .utf8) ?? ""
    }
}
