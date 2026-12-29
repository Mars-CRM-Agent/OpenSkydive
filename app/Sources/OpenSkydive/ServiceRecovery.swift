// Recovery from a service that stopped (issue #157): Restart service works whenever the app hosts the service or
// nobody serves the port, not only while a child still runs, and the status row says why the last child stopped,
// from the "openskydive: fatal:" line the service writes to stderr (service.log) before it exits (src/crash-log.js).
import Foundation

extension ServiceSupervisor {
    /// Restart service can act: the app hosts the service, or nobody serves the port. Only a service run by
    /// another program (a LaunchAgent, a terminal) is restarted there.
    var canRestart: Bool { mode != .external }

    /// The service is not running (exited, waiting to start again, or never started): logs go without it.
    var isDown: Bool { if case .down = mode { return true } else { return false } }

    /// "exited with status 1 · TypeError: …" when the service said why, else "exited with status 1".
    func exitReason(_ status: Int32) -> String {
        let exited = String(ui: "exited with status \(String(status))")
        guard status != 0, let why = Self.lastFatal(since: logStart) else { return exited }
        return "\(exited) · \(why)"
    }

    /// The last "openskydive: fatal:" line the child that just exited wrote to service.log (after offset `since`).
    static func lastFatal(since: UInt64, prefix: String = "openskydive: fatal:", tail: UInt64 = 16_384) -> String? {
        let url = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/OpenSkydive/service.log")
        guard let h = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? h.close() }
        let size = (try? h.seekToEnd()) ?? 0
        try? h.seek(toOffset: max(since, size > tail ? size - tail : 0))
        guard let data = try? h.readToEnd() else { return nil }
        let text = String(decoding: data, as: UTF8.self)
        guard let line = text.split(whereSeparator: \.isNewline).last(where: { $0.hasPrefix(prefix) }) else { return nil }
        let why = line.dropFirst(prefix.count).trimmingCharacters(in: .whitespaces)
        return why.isEmpty ? nil : (why.count > 160 ? String(why.prefix(160)) + "…" : why)
    }
}
