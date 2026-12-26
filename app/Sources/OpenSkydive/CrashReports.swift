// Crash reports: MetricKit hands the app its last crash on the next launch (MXCrashDiagnostic), and the app writes
// one allowlisted report per crash to <state>/crash-reports/pending, where the service sends it
// (src/telemetry/crashes.js). Only while the service's `enabled` marker exists (signed in, usage log on); otherwise
// nothing is written. The report carries the crashing thread's binary names, Mach-O UUIDs and offsets, the
// exception or signal name and the time; never the exception reason, memory regions or anything else MetricKit gives.
import Foundation
import MetricKit

final class CrashReports: NSObject, MXMetricManagerSubscriber {
    static let shared = CrashReports()
    static var dir: URL { StateDir.url.appendingPathComponent("crash-reports") }
    /// The app's own code: the main executable (VoiceGlowKit is linked into it).
    static let ownBinaries: Set<String> = ["OpenSkydive"]

    func start() { MXMetricManager.shared.add(self) }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let marker = Self.dir.appendingPathComponent("enabled")
        guard FileManager.default.fileExists(atPath: marker.path) else { return }
        for payload in payloads {
            for crash in payload.crashDiagnostics ?? [] {
                guard let report = Self.report(crash, at: payload.timeStampEnd) else { continue }
                Self.write(report)
            }
        }
    }

    static func write(_ report: [String: Any]) {
        let pending = dir.appendingPathComponent("pending")
        guard let id = (report["report"] as? [String: Any])?["id"] as? String,
              let data = try? JSONSerialization.data(withJSONObject: report) else { return }
        try? FileManager.default.createDirectory(at: pending, withIntermediateDirectories: true)
        try? data.write(to: pending.appendingPathComponent("\(id).json"), options: .atomic)
    }

    /// The pending report of one crash, or nil when MetricKit gave no frame of the crashing thread.
    static func report(_ crash: MXCrashDiagnostic, at time: Date) -> [String: Any]? {
        let meta = crash.metaData
        let frames = Self.frames(crash.callStackTree.jsonRepresentation())
        guard !frames.isEmpty else { return nil }
        var kind = "signal", type = machName(crash.exceptionType?.intValue, signal: crash.signal?.intValue)
        if #available(macOS 14.0, *), let reason = crash.exceptionReason, !reason.exceptionName.isEmpty {
            kind = "exception"; type = reason.exceptionName // the name only, never composedMessage
        }
        var envelope: [String: Any] = [
            "platform": "macos",
            "channel": channel,
            "app_version": appVersion(meta),
            "build": meta.applicationBuildVersion,
            "os_version": osVersion(meta.osVersion),
        ]
        if let arch = arch(meta.platformArchitecture) { envelope["arch"] = arch }
        envelope["report"] = [
            "id": UUID().uuidString.lowercased(),
            "occurred_at": ISO8601DateFormatter().string(from: time),
            "kind": kind,
            "type": type,
            "frames": frames,
        ] as [String: Any]
        return envelope
    }

    #if DEBUG
    static let channel = "testing"
    #else
    static let channel = "release"
    #endif

    /// The crashing thread's frames, top first: MetricKit's root frame is the crash site, each subFrame its caller.
    static func frames(_ json: Data) -> [[String: Any]] {
        guard let tree = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
              let stacks = tree["callStacks"] as? [[String: Any]] else { return [] }
        let thread = stacks.first { ($0["threadAttributed"] as? Bool) == true } ?? stacks.first
        var frame = (thread?["callStackRootFrames"] as? [[String: Any]])?.first
        var out: [[String: Any]] = []
        while let f = frame, out.count < 32 {
            var item: [String: Any] = [:]
            let name = (f["binaryName"] as? String) ?? "[anon]"
            item["own"] = ownBinaries.contains(name)
            item["module"] = name
            if let uuid = f["binaryUUID"] as? String { item["image_id"] = uuid }
            if let offset = (f["offsetIntoBinaryTextSegment"] as? NSNumber)?.uint64Value { item["offset"] = offset }
            if item["offset"] != nil { out.append(item) }
            frame = (f["subFrames"] as? [[String: Any]])?.first
        }
        return out
    }

    /// "macOS 27.2.1 (26B131)" -> "27.2.1 (26B131)".
    static func osVersion(_ s: String) -> String {
        let trimmed = s.replacingOccurrences(of: "macOS ", with: "").replacingOccurrences(of: "Mac OS X ", with: "")
        return trimmed.isEmpty ? ProcessInfo.processInfo.operatingSystemVersionString : trimmed
    }

    static func appVersion(_ meta: MXMetaData) -> String {
        // macOS 14 gives the crashing build's version in the payload's JSON; this build's otherwise.
        if let json = try? JSONSerialization.jsonObject(with: meta.jsonRepresentation()) as? [String: Any],
           let v = json["appVersion"] as? String, !v.isEmpty { return v }
        return Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
    }

    static func arch(_ s: String) -> String? {
        if s.hasPrefix("arm64") { return "arm64" }
        if s.hasPrefix("x86_64") || s.hasPrefix("x86-64") { return "x86_64" }
        return nil
    }

    /// The Mach exception's name; an EXC_CRASH (abort, an uncaught signal) is named by its signal.
    static func machName(_ exception: Int?, signal: Int?) -> String {
        let signals = [4: "SIGILL", 5: "SIGTRAP", 6: "SIGABRT", 7: "SIGEMT", 8: "SIGFPE", 9: "SIGKILL",
                       10: "SIGBUS", 11: "SIGSEGV", 12: "SIGSYS", 13: "SIGPIPE", 15: "SIGTERM"]
        let exceptions = [1: "EXC_BAD_ACCESS", 2: "EXC_BAD_INSTRUCTION", 3: "EXC_ARITHMETIC", 4: "EXC_EMULATION",
                          5: "EXC_SOFTWARE", 6: "EXC_BREAKPOINT", 7: "EXC_SYSCALL", 8: "EXC_MACH_SYSCALL",
                          9: "EXC_RPC_ALERT", 11: "EXC_RESOURCE", 12: "EXC_GUARD", 13: "EXC_CORPSE_NOTIFY"]
        if let e = exception, e != 10, let name = exceptions[e] { return name }
        if let s = signal, let name = signals[s] { return name }
        if let e = exception { return e == 10 ? "EXC_CRASH" : "EXC_\(e)" }
        return signal.map { "SIG\($0)" } ?? "unknown"
    }
}

#if DEBUG
extension CrashReports {
    /// Debug builds only: `--crash-test` crashes the app two seconds after launch (EXC_BAD_ACCESS in own code).
    static func crashTestIfAsked() {
        guard CommandLine.arguments.contains("--crash-test") else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { crashNow() }
    }

    @inline(never) static func crashNow() {
        let p = UnsafeMutablePointer<Int>(bitPattern: 0x10)!
        p.pointee = 42
    }
}
#endif
