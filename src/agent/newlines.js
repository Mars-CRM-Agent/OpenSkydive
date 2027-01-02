// An escaped newline ("\\n", the two characters) that a model wrote where it meant a line break. Mars-Live sent
// "一二三\\n四五六" to a document tool and "\\n四五六" to type_text (Mac bench, 2026-12-26), and both were typed or saved as
// the characters. Only the safe case is converted: text with no real line break where every escaped one is followed by
// a non-ASCII character (Chinese, Japanese, accented text), which no path or code would be. Anything else stays as written.
export function wideNewlines(text) {
  if (typeof text !== "string" || /[\r\n]/.test(text) || !text.includes("\\n")) return text;
  if (/\\n(?=[\x00-\x7f]|$)/.test(text) || /\\\\n/.test(text)) return text;
  return text.replaceAll("\\n", "\n");
}
