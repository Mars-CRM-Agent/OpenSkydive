// Send logs to support while the local service is down (issue #157). The upload normally goes through the service
// (POST /account/logs); when nothing answers on its port, the app runs the service's own one-shot command
// `node bin/openskydive.js logs` (src/account/offline-logs.js), which reads and redacts the same files, uses the same
// device token and posts to the same endpoint. Nothing more is collected than through the service.
import Foundation

enum OfflineLogs {
    /// The files the upload would send, as GET /account/logs.
    static func files() async throws -> [AccountFile] {
        struct Files: Decodable { let files: [AccountFile] }
        return try JSONDecoder().decode(Files.self, from: await run(["--preview"], stdin: nil)).files
    }

    /// Uploads them with the note; the support ticket id, as POST /account/logs.
    static func send(note: String, client: String) async throws -> String {
        struct Ticket: Decodable { let id: String }
        let body = try JSONSerialization.data(withJSONObject: ["note": note, "client": client])
        return try JSONDecoder().decode(Ticket.self, from: await run([], stdin: body)).id
    }

    /// The diagnostic ID, as GET /account/diag-id.
    static func diagnosticId() async throws -> DiagnosticID {
        try JSONDecoder().decode(DiagnosticID.self, from: await run(["--diag-id"], stdin: nil))
    }

    private static func run(_ args: [String], stdin: Data?) async throws -> Data {
        let found = await MainActor.run { (ServiceSupervisor.nodeBinary(), ServiceSupervisor.serviceScript()) }
        guard let node = found.0, let script = found.1 else {
            throw AccountError(message: String(ui: "Node.js or the service files were not found"))
        }
        return try await withCheckedThrowingContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                let p = Process()
                p.executableURL = node
                p.arguments = [script.path, "logs"] + args
                p.currentDirectoryURL = script.deletingLastPathComponent().deletingLastPathComponent()
                let input = Pipe(), output = Pipe()
                p.standardInput = input
                p.standardOutput = output
                p.standardError = FileHandle.nullDevice
                do { try p.run() } catch {
                    cont.resume(throwing: AccountError(message: String(ui: "The service did not answer."))); return
                }
                if let stdin { input.fileHandleForWriting.write(stdin) }
                try? input.fileHandleForWriting.close()
                let timer = DispatchWorkItem { if p.isRunning { p.terminate() } }
                DispatchQueue.global().asyncAfter(deadline: .now() + 90, execute: timer)
                let data = output.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                timer.cancel()
                let last = String(decoding: data, as: UTF8.self).split(whereSeparator: \.isNewline).last.map(String.init) ?? ""
                let json = Data(last.utf8)
                struct Failure: Decodable { let error: String?; let message: String? }
                if p.terminationStatus == 0, !last.isEmpty { cont.resume(returning: json); return }
                let f = try? JSONDecoder().decode(Failure.self, from: json)
                cont.resume(throwing: AccountError(message: f?.message ?? String(ui: "The service did not answer."), code: f?.error))
            }
        }
    }
}
