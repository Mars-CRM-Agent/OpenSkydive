// The printed words a request names ("在屏幕上把写着周六早上集合的那条消息框出来"). The user read them off the page, so where
// they are printed is where the mark goes: a planner that saw the page still put one line under the message below it and
// a note far from it (Windows, 2026-12-25). lines: the look's print, [{tokens: [[text, x, y, w, h], ...]}].
import { marksPage } from "./page-mark.js";
import { findText } from "./snap.js";

const DIGIT = { 零: "0", 〇: "0", 一: "1", 二: "2", 两: "2", 兩: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9", 十: "10" };
const STROKES = ["rect", "underline", "line", "arrow", "circle"];
// "the one below it", "下一条": the words name another place than their own.
const BESIDE_IT = /[上下前后後][一两兩几幾]?[条條行句段个個]|(?:上面|下面|前面|后面|後面|旁边|旁邊)的?(?:那|这|這|第|一[条條行句个個])|\b(?:above|below|next to|before|after|under) (?:the|that|this|it)\b/i;
const WHOLE = /[那这這整][一]?[条條句行段]|消息|訊息|\b(?:message|sentence|line)\b/i;
// How to mark, not what: a page that prints these words is not named by them.
const HOW = /在?(?:屏幕|螢幕|页面|頁面)上面?[给給把将將]?|(?:下面)?[画畫划劃][^，。,.]{0,6}[线線框圈头頭]|[框圈标標][出起][来來]?|(?:旁边|旁邊)(?:标注|標註|写|寫).*$|(?:标注|標註)?(?:[几幾]个字|[几幾]個字|一句话|一句話).*$/gu;
const ANSWERS = /答案|题|題|填|空格|\b(?:answers?|questions?|blanks?|fill)\b/i;
const letter = /[\p{L}\p{N}]/u, cjk = /[\u3400-\u9fff]/;

/** Letters only, one spelling of a number, with each one's index in the text. */
function spell(text) {
  const out = [];
  [...text].forEach((ch, i) => { if (ch === "\u0001") out.push([ch, i]); else if (letter.test(ch)) for (const c of DIGIT[ch] ?? ch.toLowerCase()) out.push([c, i]); });
  return out;
}

/** The longest run of letters of a that b has too: [start, length] in a. */
function common(a, b) {
  let best = [0, 0], prev = [];
  for (let i = 0; i < a.length; i++) {
    const row = [];
    for (let j = 0; j < b.length; j++) if (a[i][0] === b[j][0]) { row[j] = (prev[j - 1] ?? 0) + 1; if (row[j] > best[1]) best = [i - row[j] + 1, row[j]]; }
    prev = row;
  }
  return best;
}

/** The words of the page this request names, as printed, or null. */
export function quotedWords(said, lines) {
  if (!marksPage(said) || BESIDE_IT.test(said)) return null;
  const want = spell(said.replace(HOW, "\u0001"));
  let best = null;
  for (const l of lines ?? []) {
    if (!l.tokens?.length) continue;
    // Words are joined as they are read: no space between two CJK characters.
    const raw = l.tokens.reduce((s, t) => s + (s && !(cjk.test(s.at(-1)) || cjk.test(t[0][0])) ? " " : "") + t[0], ""), have = spell(raw), [at, n] = common(have, want);
    if (n <= (best?.n ?? 0)) continue;
    best = { n, raw: [...raw], from: have[at][1], to: have[at + n - 1][1] };
  }
  if (!best) return null;
  let { from, to, raw } = best;
  const text = raw.slice(from, to + 1).join("");
  if (best.n < (cjk.test(text) ? 5 : 9)) return null; // shorter runs are chance: "第二行", "the line"
  // "that message", "that sentence": all of it, to the full stops round the words.
  const stop = (i) => /[。！？!?；;]/.test(raw[i]) || (raw[i] === "." && (i === raw.length - 1 || raw[i + 1] === " "));
  if (WHOLE.test(said)) { while (from > 0 && !stop(from - 1)) from--; while (to < raw.length - 1 && !stop(to)) to++; }
  return raw.slice(from, to + 1).join("").trim();
}

// The items on the words the request names: the one mark takes them as its text (snap-marks.js, snap.js find them), and a
// note drawn alone stands beside them. at(text): the words' box in the items' space.
function onQuoted(items, text, at) {
  const strokes = items.filter((it) => STROKES.includes(it?.type) && it.on !== "axes"), notes = items.filter((it) => it && (it.type === "text" || (it.type == null && it.text != null)));
  if (strokes.length === 1 && strokes.length + notes.length === items.length) {
    const mark = strokes[0];
    // Its own text that is printed on the page stands: the planner may mark a part of the sentence.
    const words = mark.text && at(mark.text) ? mark.text : text;
    // A label that only repeats the marked words is no note.
    const same = (t) => spell(String(t ?? "")).map((c) => c[0]).join(""), own = same(words);
    return items.map((it) => {
      if (it !== mark) return it;
      const { label, ...rest } = it;
      return { ...rest, text: words, ...(label && !own.includes(same(label)) && { label }) };
    }).filter((it) => !(it?.type === "text" && it.beside != null && own.includes(same(it.text))));
  }
  if (strokes.length || notes.length !== 1 || notes[0].q != null || items.length !== 1 || ([...String(notes[0].text)].length > 5 && at(notes[0].text))) return items;
  const b = at(text);
  return b ? [{ ...notes[0], type: "text", x: b.x + b.w, y: b.y, free: true, note: true }] : items;
}

/**
 * The items of a run that was asked, in the words said, to mark something printed. Its texts are notes, never answers
 * for a blank (place.js seatOnBlanks). toX, toY: picture pixels to the items' space; win: the window, in the picture.
 */
export function quotedItems(items, { said, lines, win = null, toX = (v) => v, toY = toX } = {}) {
  if (!Array.isArray(items) || !marksPage(said)) return items;
  const list = ANSWERS.test(said) ? items : items.map((it) => (it && (it.type === "text" || (it.type == null && it.text != null)) && it.q == null && it.on !== "axes" ? { ...it, note: true } : it));
  const boxOf = (ts) => { const x = Math.min(...ts.map((t) => t[1])), y = Math.min(...ts.map((t) => t[2])); return { x, y, w: Math.max(...ts.map((t) => t[1] + t[3])) - x, h: Math.max(...ts.map((t) => t[2] + t[4])) - y }; };
  const inWin = (l) => { const b = boxOf(l.tokens), x = b.x + b.w / 2, y = b.y + b.h / 2; return !win || (x >= win.x && x <= win.x + win.w && y >= win.y && y <= win.y + win.h); };
  const mine = (lines ?? []).filter((l) => l.tokens?.length && inWin(l)), text = quotedWords(said, mine);
  if (!text) return list;
  const at = (t) => { const hit = findText(mine, t)[0]; if (!hit) return null; const b = boxOf(hit.lines.flat()); return { x: toX(b.x), y: toY(b.y), w: toX(b.w), h: toY(b.h) }; };
  return at(text) ? onQuoted(list, text, at) : list;
}
