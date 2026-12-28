// Checks app/Sources/OpenSkydive/MarkIntent.swift against test/fixtures/mark-intent.json, the sentences and
// sessions src/point/invoke.js passes. Built and run by test/mark-intent-apps.test.js on macOS:
//   swiftc -o <tmp>/mark-intent app/Sources/OpenSkydive/MarkIntent.swift test/swift/mark-intent/main.swift
//   <tmp>/mark-intent test/fixtures/mark-intent.json
import Foundation

let data = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let fixture = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
var failures: [String] = []

for c in fixture["intent"] as! [[String: Any]] {
    let text = c["text"] as! String
    let want = c["intent"] as? String
    if MarkIntent.kind(text)?.rawValue != want { failures.append("intent of \(text): \(MarkIntent.kind(text)?.rawValue ?? "nil"), want \(want ?? "nil")") }
    if MarkIntent.bare(text) != (c["bare"] as! Bool) { failures.append("bare \(text): \(MarkIntent.bare(text))") }
}

for s in fixture["sessions"] as! [[String: Any]] {
    var session = MarkSession()
    var shots = 0, cleared = false
    var delivered: [Bool] = []
    let words = s["words"] as! Bool, clicks = s["clicks"] as! Bool
    for step in s["steps"] as! [[String: Any]] {
        if let t = step["heard"] as? String {
            let r = session.heard(t, words: words)
            if r.shoot { shots += 1 }
            if r.clear { cleared = true }
        }
        if let n = step["click"] as? Int { for _ in 0..<n where session.click(enabled: clicks) { shots += 1 } }
        if let t = step["end"] as? String { delivered.append(session.end(t)) }
        if step["stop"] != nil { session.stop() }
    }
    let name = s["name"] as! String
    if shots != s["shots"] as! Int { failures.append("\(name): shots \(shots)") }
    if delivered != s["delivered"] as! [Bool] { failures.append("\(name): delivered \(delivered)") }
    if session.armed != s["armed"] as! Bool { failures.append("\(name): armed \(session.armed)") }
    if (s["cleared"] as? Bool) == true, !cleared { failures.append("\(name): not cleared") }
}

// A shot that answers after its take ended must be faded by the caller: taking says which side it is on.
do {
    var session = MarkSession()
    session.begin()
    if !session.taking { failures.append("taking: false during a take") }
    _ = session.end("圈一下这里")
    if session.taking { failures.append("taking: true after the take ended") }
    _ = session.heard("这里", words: false)
    if !session.taking { failures.append("taking: false while the next request is heard") }
    session.stop()
    if session.taking { failures.append("taking: true after voice mode ended") }
}

if failures.isEmpty { print("ok") } else { print(failures.joined(separator: "\n")); exit(1) }
