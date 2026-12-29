// Staging, verification, atomic replacement and relaunch for macOS self-updates.
import AppKit
import CryptoKit
import Foundation
import Security

struct UpdateRelease: Equatable, Sendable {
    let version: String
    let tag: String
    let page: URL
    let assetName: String?
    let assetURL: URL?
    let sha256: String?
    var canSelfUpdate: Bool { assetURL != nil && sha256 != nil }
}

enum UpdateError: LocalizedError, Equatable {
    case download
    case checksum
    case extract
    case signature
    case notWritable
    case install

    var errorDescription: String? {
        switch self {
        case .download: return "Download failed."
        case .checksum: return "Checksum verification failed."
        case .extract: return "Could not extract the update archive."
        case .signature: return "Code signature verification failed."
        case .notWritable: return "OpenSkydive cannot be updated in its current folder."
        case .install: return "Could not install the update."
        }
    }
}

enum UpdateInstaller {
    static var hostAppURL: URL {
        if let override = ProcessInfo.processInfo.environment["OPENSKYDIVE_UPDATE_TARGET"], !override.isEmpty {
            return URL(fileURLWithPath: override)
        }
        return Bundle.main.bundleURL
    }

    static func isReplaceable(_ hostApp: URL) -> Bool {
        let fm = FileManager.default
        let path = hostApp.path
        guard hostApp.pathExtension == "app", !path.contains("/AppTranslocation/") else { return false }
        return fm.isWritableFile(atPath: hostApp.deletingLastPathComponent().path) && fm.isWritableFile(atPath: path)
    }

    static func allowsURL(_ url: URL, customFeed: Bool) -> Bool {
        if url.scheme == "https" { return true }
        guard customFeed else { return false }
        if url.isFileURL { return true }
        return url.scheme == "http" && (url.host == "127.0.0.1" || url.host == "localhost")
    }

    /// Where the update archive is fetched from, in order. The official feed's versioned zip goes through the
    /// openskydive.bot download edge first: it redirects mainland China to the mirror CDN and everyone else to the
    /// same GitHub Releases asset, so a network that cannot reach GitHub's asset host still updates. The bytes are
    /// identical and are checked against the feed's SHA-256 either way; the GitHub asset URL stays as the fallback.
    static func downloadURLs(assetName: String, assetURL: URL, customFeed: Bool) -> [URL] {
        guard !customFeed, isVersionedArchive(assetName),
              let edge = URL(string: "https://openskydive.bot/download/\(assetName)"), edge != assetURL else { return [assetURL] }
        return [edge, assetURL]
    }

    /// `OpenSkydive-<digits and dots>.zip`, the only archive name the download edge serves.
    static func isVersionedArchive(_ name: String) -> Bool {
        guard name.hasPrefix("OpenSkydive-"), name.hasSuffix(".zip") else { return false }
        let version = name.dropFirst("OpenSkydive-".count).dropLast(".zip".count)
        return !version.isEmpty && version.first != "." && version.last != "." && !version.contains("..")
            && version.allSatisfy { $0.isASCII && ($0.isNumber || $0 == ".") }
    }

    /// Downloads `release.assetURL`, checks SHA-256, extracts the zip, verifies signature/notarization,
    /// and stages the new bundle beside `hostApp` so the final swap is an atomic same-volume rename.
    static func downloadAndStage(
        _ release: UpdateRelease,
        hostApp: URL,
        currentVersion: String,
        customFeed: Bool,
        onProgress: @escaping @Sendable (Double) -> Void,
        onVerifying: @escaping @Sendable () -> Void
    ) async throws -> URL {
        guard isReplaceable(hostApp) else { throw UpdateError.notWritable }
        guard let assetName = release.assetName, let assetURL = release.assetURL, let expectedSha = release.sha256,
              allowsURL(assetURL, customFeed: customFeed) else { throw UpdateError.download }
        let fm = FileManager.default
        let work = fm.temporaryDirectory.appendingPathComponent("OpenSkydiveUpdate-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: work, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: work) }

        let archive = work.appendingPathComponent(assetName)
        var fetched = false
        for url in downloadURLs(assetName: assetName, assetURL: assetURL, customFeed: customFeed) {
            try? fm.removeItem(at: archive)
            onProgress(0)
            if (try? await ArchiveDownload.fetch(url, to: archive, progress: onProgress)) != nil { fetched = true; break }
        }
        guard fetched else { throw UpdateError.download }

        onVerifying()
        let actual = try sha256(of: archive)
        guard actual == expectedSha.lowercased() else { throw UpdateError.checksum }

        let unpacked = work.appendingPathComponent("unpacked", isDirectory: true)
        try fm.createDirectory(at: unpacked, withIntermediateDirectories: true)
        let extractedApp = try extractZip(archive, to: unpacked, hostApp: hostApp)
        guard verifyBundle(extractedApp, against: hostApp, currentVersion: currentVersion) else { throw UpdateError.signature }
        return try stage(extractedApp, beside: hostApp)
    }

    /// Re-verifies the staged bundle, stops any nested native helper running from `hostApp`, and atomically swaps it in.
    static func swap(staged: URL, into hostApp: URL, currentVersion: String) throws {
        guard isReplaceable(hostApp) else { throw UpdateError.notWritable }
        guard verifyBundle(staged, against: hostApp, currentVersion: currentVersion) else {
            discardStaged(staged)
            throw UpdateError.signature
        }
        stopNestedHelper(in: hostApp)
        do { _ = try FileManager.default.replaceItemAt(hostApp, withItemAt: staged) }
        catch { throw UpdateError.install }
        discardStaged(staged)
    }

    static func discardStaged(_ staged: URL?) {
        guard let staged else { return }
        try? FileManager.default.removeItem(at: staged.deletingLastPathComponent())
    }

    /// Spawns a detached shell helper that waits for this process to exit (releasing port 18790), then opens `hostApp`.
    static func scheduleRelaunch(_ hostApp: URL, after pid: Int32 = ProcessInfo.processInfo.processIdentifier) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", "i=0; while kill -0 \"$1\" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done; open -n \"$2\"", "_", String(pid), hostApp.path]
        p.standardInput = FileHandle.nullDevice
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try? p.run()
    }

    // MARK: Internals

    static func sha256(of file: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hasher = SHA256()
        while autoreleasepool(invoking: {
            let chunk = try? handle.read(upToCount: 256 * 1024)
            guard let chunk, !chunk.isEmpty else { return false }
            hasher.update(data: chunk)
            return true
        }) {}
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private static func extractZip(_ zip: URL, to dir: URL, hostApp: URL) throws -> URL {
        let status = runProcess("/usr/bin/ditto", ["-x", "-k", zip.path, dir.path])
        guard status == 0 else { throw UpdateError.extract }
        let items = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
        let expectedID = Bundle(url: hostApp)?.bundleIdentifier
        if let exact = items.first(where: { $0.pathExtension == "app" && Bundle(url: $0)?.bundleIdentifier == expectedID }) {
            return exact
        }
        if let app = items.first(where: { $0.pathExtension == "app" }) { return app }
        throw UpdateError.extract
    }

    private static func stage(_ source: URL, beside hostApp: URL) throws -> URL {
        let fm = FileManager.default
        do {
            let folder = try fm.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: hostApp, create: true)
            let dest = folder.appendingPathComponent(hostApp.lastPathComponent)
            try fm.copyItem(at: source, to: dest)
            return dest
        } catch {
            throw UpdateError.install
        }
    }

    static func verifyBundle(_ candidate: URL, against hostApp: URL, currentVersion: String) -> Bool {
        guard let hostBundle = Bundle(url: hostApp), let hostID = hostBundle.bundleIdentifier,
              let candBundle = Bundle(url: candidate), candBundle.bundleIdentifier == hostID,
              let candVersion = candBundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
              UpdateCheck.isNewer(candVersion, than: currentVersion) else { return false }
        guard verifyCodeSignature(candidate, identifier: hostID, team: teamIdentifier(of: hostApp)) else { return false }
        // Require Gatekeeper/notarization whenever the running app itself passes Gatekeeper assessment.
        if passesGatekeeper(hostApp) && !passesGatekeeper(candidate) { return false }
        return true
    }

    private static func teamIdentifier(of url: URL) -> String? {
        var code: SecStaticCode?
        guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code else { return nil }
        var info: CFDictionary?
        guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
              let dict = info as? [String: Any] else { return nil }
        return dict[kSecCodeInfoTeamIdentifier as String] as? String
    }

    private static func verifyCodeSignature(_ url: URL, identifier: String, team: String?) -> Bool {
        var code: SecStaticCode?
        guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code else { return false }
        var req: SecRequirement?
        if let team {
            guard [identifier, team].allSatisfy({ $0.allSatisfy { $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" } }) else { return false }
            let expr = "anchor apple generic and identifier \"\(identifier)\" and certificate leaf[subject.OU] = \"\(team)\""
            guard SecRequirementCreateWithString(expr as CFString, [], &req) == errSecSuccess else { return false }
        }
        let flags = SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSCheckNestedCode | kSecCSStrictValidate)
        return SecStaticCodeCheckValidity(code, flags, req) == errSecSuccess
    }

    private static func passesGatekeeper(_ url: URL) -> Bool {
        runProcess("/usr/sbin/spctl", ["--assess", "--type", "execute", url.path]) == 0
    }

    private static func stopNestedHelper(in hostApp: URL) {
        let helper = hostApp.appendingPathComponent("Contents/Helpers/OpenSkydiveNative.app/Contents/MacOS/OSDNative").path
        guard runProcess("/usr/bin/pkill", ["-TERM", "-f", "^\(helper)"]) == 0 else { return }
        for _ in 0..<20 {
            if runProcess("/usr/bin/pgrep", ["-f", "^\(helper)"]) != 0 { break }
            usleep(100_000)
        }
    }

    @discardableResult
    private static func runProcess(_ path: String, _ args: [String]) -> Int32 {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: path)
        p.arguments = args
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        do { try p.run(); p.waitUntilExit(); return p.terminationStatus } catch { return -1 }
    }
}

private final class ArchiveDownload: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private let destination: URL
    private let progress: @Sendable (Double) -> Void
    private var continuation: CheckedContinuation<Void, any Error>?
    private var moveError: (any Error)?

    private init(destination: URL, progress: @escaping @Sendable (Double) -> Void) {
        self.destination = destination
        self.progress = progress
    }

    static func fetch(_ url: URL, to destination: URL, progress: @escaping @Sendable (Double) -> Void) async throws {
        if url.isFileURL {
            try FileManager.default.copyItem(at: url, to: destination)
            progress(1)
            return
        }
        let dl = ArchiveDownload(destination: destination, progress: progress)
        let session = URLSession(configuration: .ephemeral, delegate: dl, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        try await withCheckedThrowingContinuation { cont in
            dl.continuation = cont
            session.downloadTask(with: url).resume()
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard totalBytesExpectedToWrite > 0 else { return }
        progress(min(1, Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)))
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        if let http = downloadTask.response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            moveError = URLError(.badServerResponse)
            return
        }
        do { try FileManager.default.moveItem(at: location, to: destination) } catch { moveError = error }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        if let err = error ?? moveError { continuation?.resume(throwing: err) } else { continuation?.resume() }
        continuation = nil
    }
}
