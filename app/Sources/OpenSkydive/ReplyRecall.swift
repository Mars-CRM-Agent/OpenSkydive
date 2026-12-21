// "I missed that": a short instruction asking for the last reply again ("来不及看", "刚才说什么", "再说一遍",
// "say that again") shows the most recent result card again instead of starting a task; "上一条回复" steps one
// reply further back. The card then stays at least `holdSeconds`, and when the user said it went too fast it
// also says how to keep results longer. Windows does the same (app-win CommandBar/ReplyRecall.cs); keep the
// phrase lists in step.
import Foundation

@MainActor
final class ReplyRecall {
    enum Ask: Equatable { case tooFast, again, earlier }
    struct Reply: Equatable { let text: String; let ok: Bool }

    /// Replies kept for recall, newest last.
    static let keep = 5
    /// A recalled card stays at least this long, whatever the setting.
    static let holdSeconds = 30

    private(set) var replies: [Reply] = []
    /// How far back the last recall went: 0 is the newest reply.
    private var back = 0
    /// Seconds the card on screen stays at least (OutputExpiry); 0 for a normal result.
    private(set) var hold = 0

    func record(_ text: String, ok: Bool) {
        guard !text.isEmpty else { return }
        replies.append(Reply(text: text, ok: ok))
        if replies.count > Self.keep { replies.removeFirst(replies.count - Self.keep) }
        back = 0
        hold = 0
    }

    /// The reply `ask` wants, or nil when there is none (that far back); sets the card's hold.
    func pick(_ ask: Ask) -> Reply? {
        guard !replies.isEmpty else { return nil }
        if ask == .earlier { guard back + 1 < replies.count else { return nil }; back += 1 } else { back = 0 }
        hold = Self.holdSeconds
        return replies[replies.count - 1 - back]
    }

    func release() { hold = 0 }

    // MARK: Matching

    private static let tooFast = ["来不及看", "来不及读", "没来得及", "没看清", "没看到", "看不清", "太快了", "消失太快", "一下就没了",
                                  "來不及看", "來不及讀", "沒來得及", "沒看清", "沒看到", "看不清", "消失太快", "一下就沒了",
                                  "toofast", "didntcatch", "missedit", "couldntread", "didntseeit"]
    private static let again = ["刚才说什么", "刚才说了什么", "刚刚说什么", "刚刚说了什么", "你说什么", "再说一遍", "再说一次", "重复一遍",
                                "刚才的回复", "刚才的结果", "上次的回复", "最近的回复", "再显示一下", "再给我看看",
                                "剛才說什麼", "剛才說了什麼", "剛剛說什麼", "你說什麼", "再說一遍", "再說一次", "重複一遍",
                                "剛才的回覆", "剛才的結果", "上次的回覆", "最近的回覆", "再顯示一下",
                                "saythatagain", "whatdidyousay", "repeatthat", "showthatagain", "lastreply", "showmethelastreply"]
    private static let earlier = ["上一条回复", "前一条回复", "更早的回复", "再往前一条", "上一条结果",
                                  "上一則回覆", "前一則回覆", "更早的回覆", "再往前一則", "上一則結果",
                                  "previousreply", "earlierreply", "theonebefore"]

    /// What a short instruction asks for, or nil for anything else (a real task, which may well mention
    /// "the previous message", is long or names something to act on).
    static func ask(_ said: String) -> Ask? {
        let s = said.lowercased().filter { $0.isLetter || $0.isNumber }
        let cjk = s.unicodeScalars.contains { (0x3400...0x9FFF).contains($0.value) }
        guard !s.isEmpty, s.count <= (cjk ? 14 : 40) else { return nil }
        if earlier.contains(where: s.contains) { return .earlier }
        if tooFast.contains(where: s.contains) { return .tooFast }
        if again.contains(where: s.contains) { return .again }
        return nil
    }
}

extension HUDModel {
    /// Shows a recent reply again when `instruction` asks for one; false lets it run as a task.
    func recallReply(_ instruction: String, spoken: Bool) -> Bool {
        guard phase != .running, phase != .queued, let ask = ReplyRecall.ask(instruction) else { return false }
        NSLog("OpenSkydive: reply recall \(ask)")
        guard let reply = recall.pick(ask) else {
            showRecalled(ask == .earlier ? String(ui: "No earlier reply to show.") : String(ui: "No recent reply to show yet."), ok: true)
            return true
        }
        var line = reply.text
        if ask == .tooFast, settings.messageSeconds < OutputExpiry.range.upperBound {
            line += "\n" + String(ui: "Results disappear after \(settings.messageSeconds) s. To keep them up to 60 s, say \"keep messages for 60 seconds\" or change it in Settings › General.")
        }
        showRecalled(line, ok: reply.ok)
        if settings.speakReplies || spoken { SpeechOutput.shared.speak(reply.text, preferredLanguage: settings.speechLanguage) }
        return true
    }
}
