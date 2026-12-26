// A take that is only an exit phrase ("退出", "不用了", "stop") is sent after a short quiet, not the full pause
// (PR #228: from the end of "退出" to the bar gone took 4-6 s, of which the verdict and the collapse were 0.3 s;
// the rest was the 2 s pause and the recognizer finalizing). The model asks the service's word list (no model,
// src/agent/exitcmd.js) about each text the bar shows; a text judged an exit is sent once the microphone has
// been quiet for `quiet` and the text is unchanged. "退出计算器" said in one breath never has that quiet after
// "退出", so it is heard whole and still runs as a task; "怎么退出登录" is no exit at any point.
import Foundation

struct ExitHold {
    static let quiet: TimeInterval = 0.6
    /// The shown text the service judged an exit, or "".
    private(set) var candidate = ""

    mutating func judged(_ text: String, exit: Bool) {
        if exit { candidate = text } else if candidate == text { candidate = "" }
    }

    mutating func reset() { candidate = "" }

    /// The shown text is the judged exit, and the speaker has been quiet long enough.
    func due(shown: String, quiet: TimeInterval) -> Bool { !candidate.isEmpty && shown == candidate && quiet >= Self.quiet }
}

extension SpeechInput {
    /// The service's word list on a shown text (HUDModel+Exit.swift): an exit is sent after a short quiet.
    func exitJudged(_ text: String, exit: Bool) { if joinsSegments { exitHold.judged(text, exit: exit) } }

    static func logExitSend(_ text: String, quiet: TimeInterval) {
        logLine(String(format: "send %d chars after %.2f s quiet (exit words alone)", text.count, quiet))
    }
}
