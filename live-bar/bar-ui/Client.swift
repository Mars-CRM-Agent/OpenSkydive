import AppKit
import Carbon
import Foundation

// MARK: - IPC Client (Loopback HTTP + SSE + Bearer Token)

final class AgentClient: NSObject, URLSessionDataDelegate {
    let liveDir: URL
    var cached: IPCConfig?
    let session: URLSession
    var sseSession: URLSession?
    var sseTask: URLSessionDataTask?
    var sseBuffer = ""
    var onCursorEvent: ((CursorState) -> Void)?
    var reconnecting = false

    init(liveDir: URL) {
        self.liveDir = liveDir
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 3.0
        cfg.timeoutIntervalForResource = 5.0
        self.session = URLSession(configuration: cfg)
        super.init()
    }

    func startEventStream(onCursor: @escaping (CursorState) -> Void) {
        self.onCursorEvent = onCursor
        connectSSE()
    }

    func connectSSE() {
        sseTask?.cancel()
        sseBuffer = ""
        guard let cfg = loadIPC(),
              let url = URL(string: "http://\(cfg.host):\(cfg.port)/events") else {
            scheduleReconnect()
            return
        }
        if sseSession == nil {
            let scfg = URLSessionConfiguration.ephemeral
            scfg.timeoutIntervalForRequest = 300
            scfg.timeoutIntervalForResource = 86400
            sseSession = URLSession(configuration: scfg, delegate: self, delegateQueue: nil)
        }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(cfg.token)", forHTTPHeaderField: "Authorization")
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        sseTask = sseSession?.dataTask(with: req)
        sseTask?.resume()
    }

    func scheduleReconnect() {
        guard !reconnecting else { return }
        reconnecting = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            self?.reconnecting = false
            self?.connectSSE()
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let chunk = String(data: data, encoding: .utf8) else { return }
        sseBuffer += chunk
        while let sep = sseBuffer.range(of: "\n\n") {
            let block = String(sseBuffer[..<sep.lowerBound])
            sseBuffer = String(sseBuffer[sep.upperBound...])
            for line in block.split(separator: "\n") where line.hasPrefix("data:") {
                let jsonStr = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                guard let jdata = jsonStr.data(using: .utf8),
                      let env = try? JSONDecoder().decode(SSEEnvelope.self, from: jdata),
                      env.type == "cursor",
                      let cursor = env.cursor else { continue }
                DispatchQueue.main.async { [weak self] in
                    self?.onCursorEvent?(cursor)
                }
            }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        scheduleReconnect()
    }

    func loadIPC() -> IPCConfig? {
        let url = liveDir.appendingPathComponent("logs/ipc.json")
        guard let data = try? Data(contentsOf: url),
              let cfg = try? JSONDecoder().decode(IPCConfig.self, from: data), cfg.host == "127.0.0.1", cfg.port == 18642 else {
            return nil
        }
        cached = cfg
        return cfg
    }

    func fetchStatus(completion: @escaping (StatusSnapshot?) -> Void) {
        guard let cfg = loadIPC(),
              let url = URL(string: "http://\(cfg.host):\(cfg.port)/status") else {
            DispatchQueue.main.async { completion(nil) }
            return
        }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(cfg.token)", forHTTPHeaderField: "Authorization")
        session.dataTask(with: req) { data, resp, _ in
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200,
                  let data,
                  let snap = try? JSONDecoder().decode(StatusSnapshot.self, from: data) else {
                DispatchQueue.main.async { completion(nil) }
                return
            }
            DispatchQueue.main.async { completion(snap) }
        }.resume()
    }

    func post(path: String, body: [String: Any], completion: @escaping (Bool, String?) -> Void) {
        guard let cfg = loadIPC(),
              let url = URL(string: "http://\(cfg.host):\(cfg.port)\(path)") else {
            DispatchQueue.main.async { completion(false, "后台服务未启动") }
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(cfg.token)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        session.dataTask(with: req) { data, resp, err in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let msg = data.flatMap { String(data: $0, encoding: .utf8) } ?? err?.localizedDescription
            DispatchQueue.main.async { completion(code >= 200 && code < 300, msg) }
        }.resume()
    }
}
