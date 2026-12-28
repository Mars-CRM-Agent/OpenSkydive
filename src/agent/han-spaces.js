// The transcript a Live model gives of its own voice sometimes has a space every word or two of Chinese ("已在右 侧解 答区"),
// and the apps show it as the answer (some 90 of 999 answers, macOS and Windows, 2026-12-27).
const HAN = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}", WIDE = "，。！？；：、（）《》〈〉「」『』【】“”…";
const GAP = new RegExp(`(?<=[${HAN}])[ \\t]+(?=[${HAN}])|(?<=[${WIDE}])[ \\t]+|[ \\t]+(?=[${WIDE}])`, "gu");

/** Without the spaces between Chinese or Japanese characters, and beside their punctuation. Those beside Latin words stay. */
export const joinHan = (text) => String(text).replace(GAP, "");

/** The same for a text that comes in pieces: each call gives what to add. A space at a piece's end waits for the next piece. */
export function hanPieces() {
  let last = "", gap = "";
  return (piece) => {
    const s = gap + piece, body = s.replace(/[ \t]+$/, "");
    gap = s.slice(body.length);
    if (!body) return "";
    const added = joinHan(last + body).slice(last.length);
    last = [...body].at(-1);
    return added;
  };
}
