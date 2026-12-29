// The printed words a request names ("在屏幕上把写着周六早上集合的那条消息框出来"). The user read them off the page, so where
// they are printed is where the mark goes: a planner that saw the page still put one line under the message below it and
// a note far from it (Windows, 2026-12-25). lines: the look's print, [{tokens: [[text, x, y, w, h], ...]}].
import { KINDS } from "./board.js";
import { simplified } from "./hant.js";
import { lineNumberOf, numberedLine, onLine, saidLine } from "./numbered.js";
import { marksPage, wantsStroke } from "./page-mark.js";
import { findText } from "./snap.js";

const DIGIT = { 零: "0", 〇: "0", 一: "1", 二: "2", 两: "2", 兩: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9", 十: "10" };
const STROKES = ["rect", "underline", "line", "arrow", "circle"];
// "the one below it", "下一条": the words name another place than their own.
const BESIDE_IT = /[上下前后後][一两兩几幾]?[条條行句段个個]|(?:上面|下面|前面|后面|後面|旁边|旁邊)的?(?:那|这|這|第|一[条條行句个個])|\b(?:above|below|next to|before|after|under) (?:the|that|this|it)\b/i;
const ONE = /[那这這][一]?句|\b(?:that|this|the) sentence\b/i;
const WHOLE = /[那这這整][一]?[条條句行段]|消息|訊息|\b(?:message|sentence|line)\b/i;
// How to mark, not what: a page that prints these words is not named by them.
const HOW = /在?(?:屏幕|螢幕|页面|頁面)上面?[给給把将將]?|(?:下面)?[画畫划劃][^，。,.]{0,6}[线線框圈头頭]|[框圈标標][出起][来來]?|(?:旁边|旁邊)(?:标注|標註|写|寫).*$|(?:标注|標註)?(?:[几幾]个字|[几幾]個字|一句话|一句話).*$/gu;
export const ANSWERS = /答案|题|題|填|空格|\b(?:answers?|questions?|blanks?|fill)\b/i;
const letter = /[\p{L}\p{N}]/u, cjk = /[\u3400-\u9fff]/;

/** Letters only, one spelling of a number and of a Chinese character (simplified), with each one's index in the text. */
function spell(text) {
  const out = [];
  [...simplified(text)].forEach((ch, i) => { if (ch === "\u0001") out.push([ch, i]); else if (letter.test(ch)) for (const c of DIGIT[ch] ?? ch.toLowerCase()) out.push([c, i]); });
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

/** The same with one letter heard wrong between two runs of two or more: [start, length] when six letters are right, else null. */
function nearly(a, b) {
  let best = null;
  for (let d = 1 - b.length; d < a.length; d++) {
    let before = 0, run = 0; // right letters in a row before the wrong one, and since
    for (let i = Math.max(0, d); i < a.length && i - d < b.length; i++) {
      const x = a[i][0], y = b[i - d][0];
      if (x === y) { run++; if (before >= 2 && run >= 2 && before + run >= 6 && before + run + 1 > (best?.[1] ?? 0)) best = [i - run - before, before + run + 1]; } else { before = x === "\u0001" || y === "\u0001" ? 0 : run; run = 0; }
    }
  }
  return best;
}

/** The words of the page this request names, as printed, or null. */
export function quotedWords(said, lines) {
  return !marksPage(said) || BESIDE_IT.test(said) ? null : printedRun(said.replace(HOW, "\u0001"), lines, WHOLE.test(said));
}

// The printed words that share the longest run of letters with these; whole: all of the sentence they are part of.
function printedRun(words, lines, whole) {
  const want = spell(words);
  let best = null;
  for (const l of lines ?? []) {
    if (!l.tokens?.length) continue;
    // Words are joined as they are read: no space between two CJK characters.
    const raw = l.tokens.reduce((s, t) => s + (s && !(cjk.test(s.at(-1)) || cjk.test(t[0][0])) ? " " : "") + t[0], ""), have = spell(raw), run = common(have, want), [at, n] = run[1] < 5 && cjk.test(raw) ? nearly(have, want) ?? run : run;
    if (n <= (best?.n ?? 0)) continue;
    best = { n, raw: [...raw], from: have[at][1], to: have[at + n - 1][1] };
  }
  if (!best) return null;
  let { from, to, raw } = best;
  const text = raw.slice(from, to + 1).join("");
  if (best.n < (cjk.test(text) ? 5 : 9)) return null; // shorter runs are chance: "第二行", "the line"
  // "that message", "that sentence": all of it, to the full stops round the words.
  // "．" is how Windows reads a small "。" (2560 px wide screen scaled to 1600, 2026-12-28): the line ran into the next sentence.
  const stop = (i) => /[。．！？!?；;]/.test(raw[i]) || (raw[i] === "." && (i === raw.length - 1 || raw[i + 1] === " "));
  if (whole) { while (from > 0 && !stop(from - 1)) from--; while (to < raw.length - 1 && !stop(to)) to++; }
  return raw.slice(from, to + 1).join("").trim();
}

// The words the user gave to write ("旁边标注几个字，这里要注意"); null when they are to be thought up ("写上：为什么").
const GIVEN = /(?:(?:标注|標註|写|寫|加)上?(?:[几幾]个字|[几幾]個字|一行字|文字)[，,：:。.？?\s]+|(?:写上|寫上|标注上|標註上)[：:]\s*|\bwrite\s*[:"“])(.+)$/iu;
const THINK = /分析|解释|解釋|说明|說明|原因|为什么|為什麼|意思|怎么|怎麼|\b(?:why|explain|analy[sz]|what|how)/i;
export function givenWords(said) {
  const w = GIVEN.exec(said ?? "")?.[1].replace(/^[\s"“”「」『』]+|[\s"“”「」『』。.!！]+$/gu, "");
  return w && [...w].length <= 40 && !THINK.test(w) ? w : null;
}

// The one kind of mark the request asks for, or null: a line under words came back as a box round them.
const KIND = [["underline", /[画畫划劃][^，。,.]{0,6}[线線]|下[划劃][线線]|\bunderline\b/i], ["rect", /框|\bbox\b/i], ["arrow", /箭头|箭頭|\barrow\b/i], ["circle", /圈|\bcircle\b/i]];
const DESCRIBES = /的|几|幾|多少|\b(?:the|its|of)\b/i;
const TONGUE = /[英日韩韓法德俄中][文语語]|翻译|翻譯|\b(?:translate|in (?:english|chinese|korean|japanese))\b/i;
export const askedKind = (said) => { const k = KIND.filter(([, re]) => re.test(said)); return k.length === 1 ? k[0][0] : null; };
const POINTS = /指向|指到|指着|指著|连到|連到|\bpoint/i; // "a line pointing to it" may well be an arrow
const WRITES = /写(?!着)|寫(?!著)|字|标注|標註|注释|註釋|分析|说明|說明|解释|解釋|\b(?:write|label|note|text|word|caption|explain|name)/i;
// board.js writes the text of a kind it does not know ("check") as text.
const isText = (it) => !!it && (it.type === "text" || (it.text != null && !KINDS.includes(it.type)));
// Letters only, for "is this the same words".
const same = (t) => spell(String(t ?? "")).map((c) => c[0]).join("");
// The part of a's letters that b has too, in any order.
const shared = (a, b) => { const l = [...same(a)], o = new Set(same(b)); return l.filter((c) => o.has(c)).length / (l.length || 1); };
const markOf = (kind, text, b, rest = {}) => (kind === "circle" ? { ...rest, type: kind, text, x: b.x + b.w / 2, y: b.y + b.h / 2 } : kind === "rect" || kind === "arrow" ? { ...rest, type: kind, text } : { ...rest, type: "underline", text, from: [b.x, b.y + b.h], to: [b.x + b.w, b.y + b.h] });

// The items on the words the request names: the one mark takes them as its text (snap-marks.js, snap.js find them), and a
// note drawn alone stands beside them. at(text): the words' box in the items' space.
function onQuoted(items, text, at, said) {
  const kind = askedKind(said);
  // The marked words written as a note beside the real one: they are the mark. So is the whole printed sentence the named
  // words are part of: a "check" with that text wrote the message again next to itself (macOS, 2026-12-26).
  const again = (t) => same(t).length > 4 && (same(text).includes(same(t)) || (same(text) && same(t).includes(same(text)) && !!at(t)));
  const copy = items.length > 1 && items.every(isText) ? items.findIndex((it) => it.q == null && again(it.text)) : -1;
  if (copy >= 0) items = items.map((it, i) => (i === copy ? markOf(kind, it.text, at(it.text) ?? at(text)) : it));
  const strokes = items.filter((it) => STROKES.includes(it?.type) && it.on !== "axes"), notes = items.filter(isText);
  if (strokes.length === 1 && strokes.length + notes.length === items.length) {
    const mark = strokes[0];
    // Its own text that is printed on the page stands, but "that message" is all of it: half of one was underlined (Windows, 2026-12-26).
    const part = WHOLE.test(said) && same(mark.text) && same(text).includes(same(mark.text));
    // "That sentence" is one: the planner's text ran on over the next one, and a copy further down was marked (macOS, 2026-12-26).
    const ones = ONE.test(said) && text ? String(mark.text ?? "").split(/(?<=[。！？!?；;])/).filter((s) => same(s)) : [], one = ones.length > 1 ? ones.find((s) => again(s) && at(s))?.trim() : null;
    const words = one ?? (mark.text && !part && at(mark.text) ? mark.text : text);
    // A label that only repeats the marked words is no note.
    const own = same(words);
    return items.map((it) => {
      if (it !== mark) return it;
      const { label, ...rest } = it, long = !kind && it.type === "circle" && [...own].length > 6; // a ring nobody asked for, round half a sentence
      const turn = long || (kind && it.type !== kind && !(kind === "underline" && it.type === "arrow" && POINTS.test(said)));
      if (turn) return markOf(kind, words, at(words), it.color ? { color: it.color } : {});
      return { ...rest, text: words, ...(label && !own.includes(same(label)) && { label }) };
    }).filter((it) => !(it?.type === "text" && it.beside != null && own.includes(same(it.text))));
  }
  // The arrow asked for came with a second mark that has the words, and only a rough spot of its own: it pointed past the
  // sentence, across the line above (macOS, 2026-12-26). It points at the same words.
  const arrows = strokes.filter((it) => it.type === "arrow"), named = strokes.find((it) => it.type !== "arrow" && it.text && at(it.text));
  if (kind === "arrow" && strokes.length === 2 && arrows.length === 1 && !(arrows[0].text && at(arrows[0].text)) && named) return items.map((it) => (it === arrows[0] ? { ...it, text: named.text } : it));
  // The printed words alone, with no word on how to mark them: the way the request names. A line came back as a box, and the
  // run said the line was drawn (macOS, 2026-12-26).
  if ((kind || wantsStroke(said)) && !strokes.length && items.length === 1 && notes.length === 1 && notes[0].q == null && !WRITES.test(said) && again(notes[0].text) && at(notes[0].text)) {
    const words = WHOLE.test(said) ? text : notes[0].text;
    return [markOf(kind ?? "rect", words, at(words), notes[0].color ? { color: notes[0].color } : {})];
  }
  if (strokes.length || notes.length !== 1 || notes[0].q != null || items.length !== 1 || ([...String(notes[0].text)].length > 5 && at(notes[0].text))) return items;
  const b = at(text);
  if (!b) return items;
  // The words alone were sent back for the mark they are about, a model's turn each time (macOS, 2026-12-26).
  return [{ ...notes[0], type: "text", x: b.x + b.w, y: b.y, free: true, note: true, about: b }, ...(text && wantsStroke(said) ? [markOf(kind ?? "underline", text, b, notes[0].color ? { color: notes[0].color } : {})] : [])];
}

// A box drawn as one stroke is that box: it stayed a small frame beside the message it was about (macOS, 2026-12-26).
function frame(it) {
  const p = it?.type === "polyline" && it.on !== "axes" && Array.isArray(it.points) ? it.points : [], near = (a, b) => Math.abs(a - b) <= 4;
  if (!(p.length === 5 && near(p[0][0], p[4][0]) && near(p[0][1], p[4][1])) && !(p.length === 4 && it.closed)) return it;
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  if (w < 9 || h < 9 || !corners.every((c) => p.some((q) => near(q[0], c[0]) && near(q[1], c[1])))) return it;
  const { points, closed, ...rest } = it;
  return { ...rest, type: "rect", x, y, w, h };
}

// A mark's own label that only names the thing ("the red balloon") was not asked for: it was written on the page, far from
// the mark. It goes when the user gave other words to write, or named the thing and asked for no words at all.
function withoutNames(list, said, given) {
  const exact = given && list.some((it) => isText(it) && same(it.text) === same(given));
  const name = (it) => isText(it) && it.beside != null && it.q == null && same(it.text) && (given ? exact && !common(spell(String(it.text)), spell(given))[1] : !WRITES.test(said) && (common(spell(String(it.text)), spell(said))[1] >= spell(String(it.text)).length / 2 || (cjk.test(said) && !cjk.test(it.text) && [...same(it.text)].length > 6)));
  const gone = list.map(name);
  if (!gone.some(Boolean)) return list;
  return list.map((it) => (it?.beside > 0 ? { ...it, beside: it.beside - gone.slice(0, it.beside).filter(Boolean).length } : it)).filter((_, i) => !gone[i]);
}

// "That sentence", "that message": all of the one the only mark's own printed words are part of, or null.
function wholeOf(list, said, lines) {
  const marks = list.filter((it) => STROKES.includes(it?.type) && it.on !== "axes"), own = String(marks[0]?.text ?? "").trim();
  if (marks.length !== 1 || !(ONE.test(said) || /消息|訊息|\bmessage\b/i.test(said)) || BESIDE_IT.test(said) || same(own).length < 4 || /[。！？!?；;]./.test(own) || !findText(lines, own).length) return null;
  const all = printedRun(own, lines, true);
  return all && same(all).includes(same(own)) ? all : null;
}

// A thing that is not print: a ring where a box was asked for is a box, and the reverse. So is an arrow with a box's x, y, w
// and h: it was drawn across the balloon to be framed (Windows, 2026-12-28). A ring or a box where a line under it was
// asked for is that line along its bottom: a ring stood round the balloon and the run said underlined (Windows, 2026-12-29).
// tall: a radius' height in y units.
const under = ({ x, y, ...rest }, [x0, x1, at]) => ({ ...rest, type: "underline", from: [x0, at], to: [x1, at] });
function kindOnThing(list, said, tall) {
  const kind = askedKind(said), marks = list.filter((it) => STROKES.includes(it?.type) && it.on !== "axes"), it = marks[0], rx = it?.rx ?? it?.r ?? 18, ry = it?.boxed ? it.ry : (it?.ry ?? rx) * tall;
  if (marks.length !== 1 || it.text || !Number.isFinite(it.x) || !Number.isFinite(it.y)) return list;
  const { r, rx: _x, ry: _y, w, h, boxed, from: _f, to: _t, ...rest } = it;
  const other = kind === "rect" && it.type === "arrow" && w > 0 && h > 0 ? { ...rest, type: "rect", w, h }
    : kind === "rect" && it.type === "circle" ? { ...rest, type: "rect", x: it.x - rx, y: it.y - ry, w: 2 * rx, h: 2 * ry }
    : kind === "circle" && it.type === "rect" && w > 0 && h > 0 ? { ...rest, type: "circle", x: it.x + w / 2, y: it.y + h / 2, rx: w / 2, ry: h / 2, boxed: true }
    : kind === "underline" && (it.type === "circle" || (it.type === "rect" && w > 0 && h > 0)) ? under(rest, it.type === "circle" ? [it.x - rx, it.x + rx, it.y + ry] : [it.x, it.x + w, it.y + h]) : it;
  return list.map((o) => (o === it ? other : o));
}

/**
 * The items of a run that was asked, in the words said, to mark something printed. Its texts are notes, never answers
 * for a blank (place.js seatOnBlanks). toX, toY: picture pixels to the items' space; win: the window, in the picture.
 */
export function quotedItems(items, { said, lines, win = null, toX = (v) => v, toY = toX } = {}) {
  if (!Array.isArray(items) || !marksPage(said)) return items;
  items = items.map(frame);
  // A mark labelled with the number of the line the request names: the number is no words to find. "2" on an arrow to
  // line 2 was found in "42" on line 7, and the arrow went there while the run said done (Windows, 2026-12-29).
  const n = saidLine(said);
  if (n) items = items.map((it) => (STROKES.includes(it?.type) && lineNumberOf(it.text) === n ? (({ text, ...rest }) => rest)(it) : it));
  let list = ANSWERS.test(said) ? items : items.map((it) => (isText(it) && it.q == null && it.on !== "axes" ? { ...it, note: true } : it));
  // The user said the words to write and only the mark came: they are written, not asked for again.
  const given = givenWords(said), mark = list.findIndex((it) => STROKES.includes(it?.type) && it.on !== "axes");
  if (given && mark >= 0 && !list.some(isText)) list = [...list, { type: "text", text: given, free: true, beside: mark, note: true }];
  // The only mark's own short label is a note as well: at an arrow's tail it stood over the page's first line and the run
  // still said done (macOS, 2026-12-26).
  const tagged = list.filter((it) => STROKES.includes(it?.type) && it.on !== "axes"), tag = tagged.length === 1 && !ANSWERS.test(said) && typeof tagged[0].label === "string" ? tagged[0].label.trim() : "";
  if (tag) {
    const { label, ...bare } = tagged[0], at = list.indexOf(tagged[0]);
    list = list.map((it, i) => (i === at ? bare : it));
    if (!list.some((it) => isText(it) && same(it.text) === same(tag))) list = [...list, { type: "text", text: tag, free: true, beside: at, note: true, ...(bare.color && { color: bare.color }) }];
  }
  // The same note twice is one, the one that has a place.
  const twice = (it) => isText(it) && it.q == null && list.some((o) => o !== it && isText(o) && same(o.text) && same(o.text) === same(it.text) && (Number.isFinite(o.x) > Number.isFinite(it.x) || (Number.isFinite(o.x) === Number.isFinite(it.x) && list.indexOf(o) < list.indexOf(it))));
  if (list.some(twice) && !list.some((it) => it?.beside != null)) list = list.filter((it) => !twice(it));
  // Written in other words (a Korean note for a Chinese request, a question of the planner's own): the user's own. Words
  // that only describe what to write ("the date of today") are for the planner to fill in.
  const notes = list.filter(isText);
  if (given && notes.length === 1 && !TONGUE.test(said) && same(notes[0].text) && shared(given, notes[0].text) < (DESCRIBES.test(given) ? 0.01 : 0.5)) list = list.map((it) => (it === notes[0] ? { ...it, text: given } : it));
  // "Beside this message, note: take care here": the request itself was written out round the words given (Windows, 2026-12-26).
  if (given && notes.length === 1 && same(notes[0].text) !== same(given) && same(notes[0].text).includes(same(given)) && /旁[边邊]|标注|標註|\b(?:beside|next to|note)\b/i.test(notes[0].text)) list = list.map((it) => (isText(it) ? { ...it, text: given } : it));
  list = withoutNames(list, said, given);
  const boxOf = (ts) => { const x = Math.min(...ts.map((t) => t[1])), y = Math.min(...ts.map((t) => t[2])); return { x, y, w: Math.max(...ts.map((t) => t[1] + t[3])) - x, h: Math.max(...ts.map((t) => t[2] + t[4])) - y }; };
  const inWin = (l) => { const b = boxOf(l.tokens), x = b.x + b.w / 2, y = b.y + b.h / 2; return !win || (x >= win.x && x <= win.x + win.w && y >= win.y && y <= win.y + win.h); };
  const mine = (lines ?? []).filter((l) => l.tokens?.length && inWin(l));
  const toBox = (b) => ({ x: toX(b.x), y: toY(b.y), w: toX(b.w), h: toY(b.h) }), row = BESIDE_IT.test(said) ? null : numberedLine(said, mine);
  if (row) return onLine(onQuoted(list, "", () => toBox(row), said), toBox(row), wantsStroke(said) ? askedKind(said) ?? "underline" : null);
  // What was heard is not always how the page spells it: a request heard in simplified characters found nothing on a page in
  // traditional ones, and half of "that sentence" was underlined (macOS, 2026-12-26). The mark's own words lead to it then.
  const text = quotedWords(said, mine) ?? wholeOf(list, said, mine);
  if (!text) return kindOnThing(list, said, toY(1) / toX(1));
  const at = (t) => { const hit = findText(mine, t)[0]; if (!hit) return null; const b = boxOf(hit.lines.flat()); return toBox(b); };
  return at(text) ? onQuoted(list, text, at, said) : list;
}
