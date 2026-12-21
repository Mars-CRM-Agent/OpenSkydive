// Spoken feedback for the command bar with macOS's built-in AVSpeechSynthesizer (Settings > Voice > "Voice
// feedback", the command bar's speaker button, or "别说话了" / "打开语音反馈"). The service decides the words
// (src/agent/narrate.js); this class only speaks them:
//   start, steer  replace whatever is being said;  progress  is dropped while anything is being said (never queued:
//   a late progress line is stale);  result  always replaces the rest.
// Barge-in: in voice mode the microphone stays on, so it also hears this voice. `bargeIn(_:)` stops speaking when a
// partial take holds words this voice did not say (the user talking over it); `recentLines` goes with each take
// to POST /agent/intent, which leaves out a take that is only the echo (src/agent/voicecmd.js).
// OPENSKYDIVE_SPEECH_LOG=<file> appends what is said and when it stops, for scripted end-to-end checks.
import AVFoundation
import Foundation

@MainActor
final class SpeechOutput: NSObject, AVSpeechSynthesizerDelegate {
    static let shared = SpeechOutput()
    enum Kind: String { case start, steer, progress, result }

    private let synthesizer = AVSpeechSynthesizer()
    private static let maxSpokenLength = 300
    /// Lines said lately; `end` is nil while one is being said. Echo can arrive a few seconds after a line ends.
    private var recent: [(text: String, end: Date?)] = []
    private static let echoWindow: TimeInterval = 5
    private let logURL = ProcessInfo.processInfo.environment["OPENSKYDIVE_SPEECH_LOG"].map { URL(fileURLWithPath: $0) }

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    var isSpeaking: Bool { synthesizer.isSpeaking }

    /// A whole reply (the result card, a recalled reply).
    func speak(_ raw: String, preferredLanguage: String) { say(raw, kind: .result, preferredLanguage: preferredLanguage) }

    func say(_ raw: String, kind: Kind, preferredLanguage: String = "") {
        let text = Self.cleanForSpeech(raw)
        guard !text.isEmpty else { return }
        if synthesizer.isSpeaking {
            if kind == .progress { log("drop progress \(text)"); return }
            synthesizer.stopSpeaking(at: .immediate)
        }
        let utterance = AVSpeechUtterance(string: text)
        if let voice = Self.pickVoice(for: text, preferredLanguage: preferredLanguage) { utterance.voice = voice }
        recent.append((text, nil))
        if recent.count > 6 { recent.removeFirst(recent.count - 6) }
        log("speak \(kind.rawValue) \(text)")
        synthesizer.speak(utterance)
    }

    func stop(_ reason: String = "stop") {
        guard synthesizer.isSpeaking else { return }
        synthesizer.stopSpeaking(at: .immediate)
        log("stop \(reason)")
    }

    /// What was said within the last few seconds (or is being said), for the intent check's echo filter.
    var recentLines: [String] {
        let now = Date()
        return recent.filter { $0.end.map { now.timeIntervalSince($0) < Self.echoWindow } ?? true }.map(\.text)
    }

    /// The user talks over the voice: a partial take with at least two words (CJK characters) of its own stops it.
    /// Echo of the voice itself never does. Returns true when it stopped speaking.
    @discardableResult
    func bargeIn(_ partial: String) -> Bool {
        guard synthesizer.isSpeaking else { return false }
        let said = Set(recentLines.flatMap(Self.units))
        let own = Self.units(partial).filter { !said.contains($0) }
        guard own.count >= 2 else { return false }
        stop("barge-in \(partial)")
        return true
    }

    /// CJK characters one by one, Latin words and numbers whole (as src/agent/voicecmd.js `units`).
    static func units(_ text: String) -> [String] {
        let lower = text.lowercased()
        let pattern = try? NSRegularExpression(pattern: "[\\u3400-\\u9fff]|[a-z0-9]+")
        let range = NSRange(lower.startIndex..., in: lower)
        return pattern?.matches(in: lower, range: range).compactMap { Range($0.range, in: lower).map { String(lower[$0]) } } ?? []
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        Task { @MainActor in self.log("audible") } // first sound: the e2e logs measure latency from "speak" to here
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let text = utterance.speechString
        Task { @MainActor in self.ended(text, "done") }
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        let text = utterance.speechString
        Task { @MainActor in self.ended(text, "cancelled") }
    }

    private func ended(_ text: String, _ how: String) {
        if let i = recent.lastIndex(where: { $0.text == text && $0.end == nil }) { recent[i].end = Date() }
        log("\(how) \(text)")
    }

    /// A decision about speech (skipped, a take heard, a verdict), in the same log for scripted checks.
    func note(_ line: String) { log(line) }

    private func log(_ line: String) {
        NSLog("OpenSkydive: speech \(line)")
        guard let logURL else { return }
        let entry = "\(ISO8601DateFormatter().string(from: Date())) \(line)\n"
        if let h = try? FileHandle(forWritingTo: logURL) { h.seekToEndOfFile(); h.write(Data(entry.utf8)); try? h.close() }
        else { try? Data(entry.utf8).write(to: logURL) }
    }

    static func cleanForSpeech(_ raw: String) -> String {
        var s = raw
        s = s.replacingOccurrences(of: "```[\\s\\S]*?```", with: " ", options: .regularExpression)
        s = s.replacingOccurrences(of: "\\[([^\\]]+)\\]\\([^)]+\\)", with: "$1", options: .regularExpression)
        s = s.replacingOccurrences(of: "[`*_#>]+", with: " ", options: .regularExpression)
        s = s.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard s.count > maxSpokenLength else { return s }
        let prefix = String(s.prefix(maxSpokenLength))
        if let end = prefix.lastIndex(where: { "。.!！？?\n".contains($0) }),
           prefix.distance(from: prefix.startIndex, to: end) > maxSpokenLength / 3 {
            return String(prefix[...end])
        }
        return prefix
    }

    /// The best installed voice for the words: Premium, then Enhanced, then the default one.
    private static func pickVoice(for text: String, preferredLanguage: String) -> AVSpeechSynthesisVoice? {
        var codes: [String] = []
        if containsCJK(text) {
            let traditional = AppLanguage.running == "zh-Hant"
                || ["hant", "tw", "hk"].contains { preferredLanguage.localizedCaseInsensitiveContains($0) }
            codes = traditional ? ["zh-TW", "zh-HK", "zh-CN"] : ["zh-CN", "zh-TW"]
        } else {
            if preferredLanguage.lowercased().hasPrefix("en") { codes.append(preferredLanguage) }
            codes += ["en-US", "en-GB"]
        }
        let all = AVSpeechSynthesisVoice.speechVoices()
        for code in codes {
            let matches = all.filter { $0.language.caseInsensitiveCompare(code) == .orderedSame }
            // Novelty voices (Eddy, Grandpa…) share the default quality: below Enhanced, the language's own default.
            if let best = matches.max(by: { $0.quality.rawValue < $1.quality.rawValue }), best.quality != .default { return best }
            if !matches.isEmpty, let plain = AVSpeechSynthesisVoice(language: code) { return plain }
        }
        return AVSpeechSynthesisVoice(language: codes.first ?? "en-US")
    }

    private static func containsCJK(_ text: String) -> Bool {
        text.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) || (0x3400...0x4DBF).contains($0.value) }
    }
}
