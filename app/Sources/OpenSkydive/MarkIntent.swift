// Marking on request (docs/point-shots.md), the macOS twin of src/point/invoke.js: the command bar takes point
// shots only after the user asks in words ("标注一下", "我来标注", "圈一下这里", "截图标注", "mark this"), and stops
// when that request is handled or the user says "关闭标注" / "别标了". A sentence that only mentions marking
// ("标注功能有问题") asks nothing. The patterns match the service's; test/fixtures/mark-intent.json holds the
// sentences and sessions all three are checked against (test/swift/mark-intent/main.swift).
import Foundation

/// The pointing words the service also uses (src/point/deixis.js), counted in a take's text.
enum PointWords {
    private static let zh = ["这个", "那个", "这里", "那里", "这儿", "那儿", "这边", "那边", "这块", "那块", "这张", "那张", "此处",
                             "這個", "那個", "這裡", "那裡", "這兒", "這邊", "這塊", "這張"]
    private static let en = try! NSRegularExpression(pattern: "\\b(this|these|here|there(?!\\s+(is|are|was|were|will|has|have)\\b))\\b",
                                                     options: [.caseInsensitive])

    static func count(_ text: String) -> Int {
        var n = 0
        for w in zh { n += text.components(separatedBy: w).count - 1 }
        // "那个" opening a take is a filler ("那个，帮我…"), not a point.
        let t = text.trimmingCharacters(in: .whitespaces)
        if (t.hasPrefix("那个") || t.hasPrefix("那個")), t.count > 2, "，, ".contains(t[t.index(t.startIndex, offsetBy: 2)]) { n -= 1 }
        n += en.numberOfMatches(in: text, range: NSRange(text.startIndex..., in: text))
        return max(0, n)
    }
}

enum MarkIntent {
    enum Kind: String { case invoke, exit }

    // 标 inside another word (目标, 坐标, 指标, 商标, 路标, 图标, 鼠标) is not "mark".
    private static let notWord = "(?<![目坐指商路图圖锦錦夺奪达達航鼠招投])"
    private static let invoke = re([
        "\(notWord)(标注|標註|标记|標記|标|標)(一下|一下子)",
        "(我来|我來|我要|帮我|幫我|给我|給我|开始|開始|进入|進入|打开|打開)(一下)?(截图|截圖)?(标注|標註|标记|標記)",
        "(标注|標註|标记|標記)(这|這|那|此)",
        "圈(一下|一圈|起来|起來|出|下)",
        "(画|畫)(个|個|一个|一個)?圈",
        "(截图|截圖|截个图|截個圖)(并|並|然后|然後|来|來|再)?(标注|標註|标记|標記)",
        "\\b(let me (mark|annotate)|i'?ll (mark|annotate)|(mark|annotate|circle) (this|that|it|here|there|these)|start (marking|annotating)|screenshot and (mark|annotate)|mark (it|this) up)\\b",
    ])
    private static let exit = re([
        "(关闭|關閉|停止|退出|取消|结束|結束)(所有|全部|一切)?(的)?(标注|標註|标记|標記)",
        "(别|別|不要|不用|甭)(再)?(标|標|圈)",
        "\\b((stop|quit|end|cancel) (marking|annotating|annotations?|the marks)|no more marks|turn off (the )?(marks|marking|annotations?))\\b",
    ])
    private static let filler = re(["[\\s\\p{P}]", "请|請|吧|啊|呀|哈|嗯|好的|好|一下|现在|現在|帮我|幫我|我来|我來|了", "\\b(please|ok|okay|now)\\b"])

    private static func re(_ parts: [String]) -> NSRegularExpression {
        try! NSRegularExpression(pattern: parts.joined(separator: "|"), options: [.caseInsensitive])
    }

    private static func lastAt(_ re: NSRegularExpression, _ s: String) -> Int {
        re.matches(in: s, range: NSRange(s.startIndex..., in: s)).last?.range.location ?? -1
    }

    private static func blank(_ re: NSRegularExpression, _ s: String) -> String {
        let m = NSMutableString(string: s)
        for r in re.matches(in: s, range: NSRange(location: 0, length: m.length)).reversed() {
            m.replaceCharacters(in: r.range, with: String(repeating: " ", count: r.range.length))
        }
        return m as String
    }

    /// What the latest of the user's marking words asks for; a stop's own words are blanked first, so
    /// "关闭标注这个" is not read as "标注这个".
    static func kind(_ text: String) -> Kind? {
        let e = lastAt(exit, text), i = lastAt(invoke, blank(exit, text))
        if i < 0 && e < 0 { return nil }
        return e >= i ? .exit : .invoke
    }

    /// Nothing but a marking request or a stop, with no pointing word: the bar handles it and does not send it.
    static func bare(_ text: String) -> Bool {
        guard kind(text) != nil, PointWords.count(text) == 0 else { return false }
        let rest = blank(filler, blank(exit, blank(invoke, text)))
        return rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

/// One command bar's marking state across takes (src/point/invoke.js MarkSession): heard() on each partial
/// result, click() on each left click, end() when a take is handed over, stop() when voice mode ends.
struct MarkSession {
    private(set) var armed = false
    private var pointed = 0
    /// A take is being heard. A shot that answers outside one has no take end left to fade its ring.
    private(set) var taking = false

    mutating func begin() { taking = true }

    /// Take a shot where the pointer is (`shoot`); clear the marks on screen (`clear`).
    mutating func heard(_ text: String, words: Bool) -> (shoot: Bool, clear: Bool) {
        taking = true // voice mode hears the next request without a new begin()
        let kind = MarkIntent.kind(text)
        if kind == .exit { armed = false; return (false, true) }
        if kind == .invoke, !armed { armed = true; pointed = 0 }
        guard armed || words else { return (false, false) } // a switch the user turned on marks without asking
        let n = PointWords.count(text)
        guard n > pointed else { return (false, false) }
        pointed = n
        return (true, false)
    }

    func click(enabled: Bool) -> Bool { armed || enabled }

    /// The take ends with `text`: true to send it. A bare request ("我来标注") is the bar's own: marking stays on
    /// and it is not sent, even when the user already clicked before it ended; those shots go with the next take.
    mutating func end(_ text: String) -> Bool {
        pointed = 0
        taking = false
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return false }
        let kind = MarkIntent.kind(s), bare = MarkIntent.bare(s)
        if kind == .exit { armed = false; return !bare }
        if kind == .invoke, bare { armed = true; return false }
        armed = false
        return true
    }

    mutating func stop() { armed = false; pointed = 0; taking = false }
}
