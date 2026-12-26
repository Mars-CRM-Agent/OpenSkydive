// Compiled with app/Sources/OpenSkydive/DoubaoASR.swift by test/doubao-handshake.test.js.
// Usage: doubao-handshake <ws url>; prints the first error DoubaoASR reports, in TEST_LANG, as one JSON line.
import Foundation

@main
enum DoubaoHandshake {
    static func main() throws {
        let args = CommandLine.arguments
        guard args.count == 2, let url = URL(string: args[1]) else {
            FileHandle.standardError.write(Data("usage: doubao-handshake <ws url>\n".utf8))
            exit(2)
        }
        let done = DispatchSemaphore(value: 0)
        let lock = NSLock()
        var first: String?
        let asr = DoubaoASR(credentials: .init(appID: "", token: "fake-not-a-key"), endpoint: url,
                            onPartial: { _ in }, onUtterance: { _ in }, onFinished: {},
                            onError: { message in
                                lock.lock(); defer { lock.unlock() }
                                if first == nil { first = message; done.signal() }
                            })
        if done.wait(timeout: .now() + 10) == .timedOut {
            print(#"{"error":null}"#)
            exit(1)
        }
        asr.cancel()
        lock.lock(); let message = first ?? ""; lock.unlock()
        let out = try JSONSerialization.data(withJSONObject: ["error": message])
        print(String(decoding: out, as: UTF8.self))
    }
}
