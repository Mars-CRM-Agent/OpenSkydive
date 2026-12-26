import Foundation

/// Words of a partial take that are the user's own, not an echo of what the voice just said (SpeechOutput.bargeIn).
/// Units are CJK characters one by one and Latin words or numbers whole (as src/agent/voicecmd.js `units`). Each
/// counts once, and CJK numerals never count: a recognizer hearing the voice through the speaker often writes
/// 已 as 一, 是 as 四 or 时 as 十 (seen on the test Mac: "已打开计算器，已将" heard as "一打开计算器，一将").
enum EchoWords {
    static let numerals = Set("零〇一二两三四五六七八九十百千万亿".map(String.init))

    static func units(_ text: String) -> [String] {
        let lower = text.lowercased()
        let pattern = try? NSRegularExpression(pattern: "[\\u3400-\\u9fff]|[a-z0-9]+")
        let range = NSRange(lower.startIndex..., in: lower)
        return pattern?.matches(in: lower, range: range).compactMap { Range($0.range, in: lower).map { String(lower[$0]) } } ?? []
    }

    static func own(_ partial: String, said lines: [String]) -> Set<String> {
        let said = Set(lines.flatMap(units))
        return Set(units(partial)).subtracting(said).subtracting(numerals)
    }
}
