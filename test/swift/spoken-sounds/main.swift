// Checks app/Sources/OpenSkydive/SpokenSounds.swift against test/fixtures/spoken-sounds.json. Built and run by
// test/spoken-sounds.test.js on macOS.
import Foundation

let data = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let fixture = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
let step = (fixture["step_ms"] as! Double) / 1000
var failures: [String] = []
for c in fixture["cases"] as! [[String: Any]] {
    var sounds = SpokenSounds(), now = Date(timeIntervalSince1970: 1_000_000)
    // The Mac level of a quiet room is near 0; Windows levels start at 0.12, as in the fixture.
    for level in c["levels"] as! [Double] { now.addTimeInterval(step); sounds.hear(CGFloat(level - 0.12), at: now) }
    let got = sounds.ago(now), want = c["spans"] as! [[Int]]
    if got != want { failures.append("\(c["name"]!): \(got), want \(want)") }
    if !sounds.ago(now.addingTimeInterval(SpokenSounds.keep + 5)).isEmpty { failures.append("\(c["name"]!): old sound is still told") }
}
print(failures.isEmpty ? "ok" : failures.joined(separator: "\n"))
exit(failures.isEmpty ? 0 : 1)
