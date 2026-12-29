import Foundation

/// How the AX dump prints an element's value on its one line.
public enum ValueText {
    /// The value on one line, each line break shown as " ¶ " and tabs as spaces. Breaks read as spaces made
    /// "第一行 苹果" look like one line, so a run that had written 苹果 on a new line typed it again and again and
    /// ended as not done. Breaks at either end are dropped.
    public static func oneLine(_ s: String) -> String {
        var out = ""
        for ch in s {
            switch ch {
            case "\r\n", "\r", "\n", "\u{0B}", "\u{2028}", "\u{2029}":
                if !out.hasSuffix(" ") { out.append(" ") }
                out.append("¶ ")
            case "\t":
                out.append(" ")
            default:
                if ch.unicodeScalars.allSatisfy({ CharacterSet.controlCharacters.contains($0) }) { continue }
                out.append(ch)
            }
        }
        return out.trimmingCharacters(in: CharacterSet(charactersIn: " ¶"))
    }
}
