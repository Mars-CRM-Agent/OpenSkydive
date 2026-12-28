// A take that is only an exit phrase ("退出", "不用了", "stop") is sent after a short quiet, not the full pause
// (PR #228: from the end of "退出" to the bar gone took 4-6 s, of which the verdict and the collapse were 0.3 s;
// the rest was the 2 s pause and the recognizer finalizing). The model asks the service's word list (no model,
// src/agent/exitcmd.js) about each text the bar shows; a text judged an exit is sent once the recognizer has
// finalized it (no live partial), with no wait for quiet. Only a final counts: a cloud
// recognizer's first partial "退出" can arrive after "计算器" was said and the room went quiet (build 993: first
// partial to exit in 150 ms), while its final covers all the audio, so "退出计算器" is heard whole and still runs
// as a task. "怎么退出登录" is no exit at any point. Mars Voice settles a word said alone after 0.8 s (gate.js).
// No quiet is awaited after the final: words after a pause join as "退出，…", which the word list takes as an exit
// anyway, and waiting for quiet held a final "退出" behind a following "你好" for 1 s (build 994).
import Foundation

struct ExitHold {
    /// Brief quiet required after a finalized exit so a leading "Stop," does not fire while the user is still speaking
    /// a follow-up ("Stop, search for Tokyo instead."). Bare exits already have >= 0.8 s of silence on finalization.
    static let quiet: TimeInterval = 0.3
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
