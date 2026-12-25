// How a name sounds, so that an app's name heard in one language finds the app named in another: "欧卡" and
// "O 卡" are Orca, "克劳德" is Claude, "威信" is 微信. No word list: Chinese characters are read through a pinyin
// table (pinyin.json, one reading per character of GB2312 and Big5), Latin letters through a few spelling rules,
// and both are folded to the same small set of sounds. A transliteration adds vowels between consonants
// (ke-lao-de for Claude) and swaps r and l, so those differences cost little and any other costs a full step.
import { readFileSync } from "node:fs";

let table = null;
function pinyinOf(ch) {
  if (!table) {
    table = new Map();
    const raw = JSON.parse(readFileSync(new URL("./pinyin.json", import.meta.url), "utf8"));
    for (const [syllable, chars] of Object.entries(raw)) for (const c of chars) table.set(c, syllable);
  }
  return table.get(ch) ?? "";
}

const HAN = /\p{Script=Han}/u;
/** The pinyin of the Chinese characters of a text, syllables joined by spaces; other text stays as it is. */
export const pinyin = (text) => [...String(text ?? "")].map((c) => (HAN.test(c) ? ` ${pinyinOf(c)} ` : c)).join("").replace(/\s+/g, " ").trim();

// Pinyin and Latin spelling -> sounds. Order matters: digraphs before single letters.
const SYLLABLE = [[/^zh|^ch|^sh/, (m) => ({ zh: "j", ch: "c", sh: "s" })[m]], [/^x/, "s"], [/^q/, "c"], [/^z/, "j"], [/^r/, "l"], [/^w(?=u)/, ""], [/^y(?=i|u)/, ""],
  [/ng$/, "n"], [/iao/, "ao"], [/ao|ou|uo/, "o"], [/^([bpmf])o$/, "$1o"], [/ei|ui/, "i"], [/ai/, "a"], [/ia|ua/, "a"], [/ie|ue/, "e"], [/iu/, "u"]];
const LATIN = [[/[^a-z0-9]/g, ""], [/x/g, "ks"], [/ck|qu?/g, "k"], [/ph/g, "f"], [/tch|ch/g, "c"], [/sh/g, "s"], [/th/g, "t"], [/wh/g, "w"], [/c(?=[eiy])/g, "s"], [/c(?!$|h)/g, "k"], [/c$/, "k"],
  [/g(?=[ei])/g, "j"], [/([aeiou])r(?=[^aeiou]|$)/g, "$1"], [/au|aw|ou|ow|oa|oo/g, "o"], [/ai|ay/g, "a"], [/ee|ea|ie|ei/g, "i"], [/y$/, "i"], [/y(?=[^aeiou])/g, "i"], [/z/g, "s"], [/r/g, "l"], [/v/g, "w"], [/([^aeiou])e$/, "$1"], [/(.)\1+/g, "$1"]];
const apply = (s, rules) => rules.reduce((t, [re, to]) => t.replace(re, to), s);

/** The sounds of a text: [{s: sound, soft: true for a vowel a transliteration may have added}]. */
export function sounds(text) {
  const out = [];
  const latin = (run) => { for (const c of apply(run.toLowerCase(), LATIN)) out.push({ s: c, soft: false }); };
  let run = "";
  for (const c of String(text ?? "").normalize("NFKC")) {
    if (!HAN.test(c)) { run += c; continue; }
    latin(run); run = "";
    const raw = pinyinOf(c);
    const syl = apply(raw, SYLLABLE);
    // ke, te, de, ge, si, fu, bu ...: the filler syllable of a lone consonant.
    const filler = /^(?:[bpmfdtgklszcr]|zh|ch|sh|j|q|x|n|h)(?:e|i|u)$/.test(raw);
    for (const x of syl) out.push({ s: x, soft: filler && /[aeiou]/.test(x) });
  }
  latin(run);
  return out.filter((x, i) => x.s !== out[i - 1]?.s || !/[aeiou]/.test(x.s)); // Ou-a reads as one vowel
}

const VOWEL = /[aeiou]/;
const PAIRS = new Set(["bp", "dt", "gk", "cj", "cs", "js", "fw", "ln", "mn", "ck", "hk"]);
const swap = (a, b) => {
  if (a === b) return 0;
  if (VOWEL.test(a) && VOWEL.test(b)) return 0.4;
  return PAIRS.has([a, b].sort().join("")) ? 0.5 : 1;
};
const drop = (x) => (x.soft ? 0.1 : VOWEL.test(x.s) ? 0.5 : 1);

/** How alike two texts sound, 0 to 1 (1: the same sounds). */
export function soundsLike(a, b) {
  const x = Array.isArray(a) ? a : sounds(a), y = Array.isArray(b) ? b : sounds(b);
  if (!x.length || !y.length) return 0;
  let row = [0];
  for (const [j, t] of y.entries()) row.push(row[j] + drop(t));
  for (const s of x) {
    const next = [row[0] + drop(s)];
    for (const [j, t] of y.entries()) next.push(Math.min(row[j + 1] + drop(s), next[j] + drop(t), row[j] + swap(s.s, t.s)));
    row = next;
  }
  const hard = (l) => l.filter((s) => !s.soft).length;
  return Math.max(0, 1 - row[y.length] / Math.max(hard(x), hard(y), 1));
}

// Sounds many speakers and recognizers do not tell apart: zh/z, sh/s, ch/c, ng/n, l/n, h/f.
const blur = (p) => p.replace(/([zcs])h/g, "$1").replace(/ng\b/g, "n").replace(/\bl/g, "n").replace(/\bh(?=u)/g, "f").replace(/\s/g, "");
/** Two texts read the same syllable by syllable: 威信 and 微信. Needs Chinese on both sides. */
export function sameReading(a, b) {
  return HAN.test(a) && HAN.test(b) && blur(pinyin(a).toLowerCase()) === blur(pinyin(b).toLowerCase());
}
