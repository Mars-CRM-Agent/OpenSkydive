// The amount a user says to confirm a payment after a spoken yes ("九十九", "99 块", "ninety-nine dollars").
// Strict: the whole utterance must be one amount, with at most a currency word; anything else, or a reading that is
// not certain ("九九", "nine ninety nine"), is null. Chinese (simplified and traditional) numerals, digits with
// thousands separators and decimals, 元/块/块钱/毛/角/分, other currencies and English number words.

const DIGIT = { 零: 0, 〇: 0, 一: 1, 壹: 1, 幺: 1, 二: 2, 贰: 2, 貳: 2, 两: 2, 兩: 2, 三: 3, 叁: 3, 參: 3, 四: 4, 肆: 4, 五: 5, 伍: 5, 六: 6, 陆: 6, 陸: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9 };
const UNIT = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };
const BIG = { 万: 1e4, 萬: 1e4, 亿: 1e8, 億: 1e8 };

// Currency words around the number, longest first. "dollar" alone does not say which dollar.
const WORDS = [
  [/^(?:人民币|人民幣|rmb|cny|yuan)$/, "CNY"], [/^(?:块钱|塊錢|块|塊|元|圆|圓)$/, "CNY"],
  [/^(?:美元|美金|usd|us dollars?)$/, "USD"], [/^(?:港币|港幣|港元|港纸|hkd|hong kong dollars?)$/, "HKD"],
  [/^(?:新台币|新臺幣|新台幣|台币|臺幣|台幣|twd)$/, "TWD"], [/^(?:新币|新幣|新加坡元|新元|sgd|singapore dollars?)$/, "SGD"],
  [/^(?:澳元|澳币|澳幣|aud)$/, "AUD"], [/^(?:加元|加币|加幣|cad)$/, "CAD"], [/^(?:欧元|歐元|eur|euros?)$/, "EUR"],
  [/^(?:英镑|英鎊|gbp|pounds?)$/, "GBP"], [/^(?:日元|日圓|日幣|円|jpy|yen)$/, "JPY"], [/^(?:韩元|韓元|krw|won)$/, "KRW"],
  [/^(?:dollars?|bucks?)$/, "dollar"],
];
const SYMBOL = { "$": "dollar", "us$": "USD", "hk$": "HKD", "nt$": "TWD", "s$": "SGD", "a$": "AUD", "c$": "CAD", "€": "EUR", "£": "GBP", "¥": "¥", "￥": "¥", "₩": "KRW" };
const DOLLARS = new Set(["$", "USD", "HKD", "TWD", "SGD", "AUD", "CAD"]);

const wordCurrency = (w) => (w ? WORDS.find(([re]) => re.test(w))?.[1] ?? null : undefined);

// A Chinese numeral, possibly mixed with digits ("1千2百", "两万三", "一百五"): null when not certain.
function hanNumber(s) {
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  let total = 0, section = 0, num = null, lastUnit = Infinity, units = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const run = /^\d+/.exec(s.slice(i));
    if (run) { if (num !== null) return null; num = Number(run[0]); i += run[0].length - 1; continue; }
    if (ch in DIGIT) { if (num !== null && num !== 0) return null; num = DIGIT[ch]; continue; } // "九九": digit after digit is not certain
    if (ch in UNIT) {
      const u = UNIT[ch]; if (u >= lastUnit) return null;
      section += (num ?? (u === 10 ? 1 : null) ?? NaN) * u; if (Number.isNaN(section)) return null;
      num = null; lastUnit = u; units++; continue;
    }
    if (ch in BIG) { section += num ?? 0; if (!section) return null; total += section * BIG[ch]; section = 0; num = null; lastUnit = Infinity; units++; continue; }
    return null;
  }
  // "一百五" = 150, "两万三" = 23000: a last single digit right after a unit takes the next lower one.
  if (num !== null && units && lastUnit !== Infinity && lastUnit > 10 && /[一二两兩三四五六七八九壹贰貳叁參肆伍陆陸柒捌玖]$/.test(s) && !/[零〇]./.test(s.slice(-2))) num *= lastUnit / 10;
  else if (num !== null && units && lastUnit === Infinity && /[万萬亿億][一二两兩三四五六七八九]$/.test(s)) num *= 1000;
  return total + section + (num ?? 0);
}

// "九十九点五", "99.5", "1,299".
function hanDecimal(s) {
  const [int, frac, extra] = s.replace(/[点點]/g, ".").split(".");
  if (extra !== undefined) return null;
  const whole = int === "" ? null : hanNumber(int);
  if (whole === null || whole === undefined) return null;
  if (frac === undefined) return whole;
  if (!frac) return null;
  const ds = [...frac].map((c) => (/\d/.test(c) ? Number(c) : DIGIT[c])); // after the point, digit by digit
  return ds.some((d) => d === undefined) ? null : Number(`${whole}.${ds.join("")}`);
}

// 九十九块五, 99元5角, 五毛, 两块三毛五: yuan, then jiao and fen.
function yuanJiaoFen(s) {
  const m = /^(?:(.+?)(?:块钱?|塊錢?|元|圆|圓))?(?:(.+?)(?:毛|角)(?:钱|錢)?)?(?:(.+?)分)?(.*)$/.exec(s);
  if (!m) return null;
  const [, y, j, f, tail] = m;
  if (!y && !j && !f) return null;
  const read = (x) => (x === undefined ? 0 : hanDecimal(x));
  const yv = read(y), jv = read(j), fv = read(f);
  let rest = 0;
  if (tail) { if (f || (!y && !j)) return null; const t = hanNumber(tail); if (t === null || t > 9) return null; rest = j ? t / 100 : t / 10; } // "九十九块五": 99.5, "两块三毛五": 2.35
  if ([yv, jv, fv].some((v) => v === null) || jv > 9 || fv > 9) return null;
  return { value: Math.round((yv + jv / 10 + fv / 100 + rest) * 100) / 100, currency: "CNY" };
}

const EN_ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const EN_TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

// "one hundred and twenty nine", "twelve thousand": null for "nine ninety nine" and other shorthand.
function enNumber(words) {
  if (!words.length) return null;
  let total = 0, cur = 0, last = null;
  for (const w of words) {
    if (w === "and") { if (last !== "hundred" && last !== "thousand") return null; continue; }
    if (w in EN_ONES) { if (last === "ones" || last === "teen" || (last === "tens" && EN_ONES[w] >= 10)) return null; cur += EN_ONES[w]; last = EN_ONES[w] >= 10 ? "teen" : "ones"; }
    else if (w in EN_TENS) { if (last === "ones" || last === "teen" || last === "tens") return null; cur += EN_TENS[w]; last = "tens"; }
    else if (w === "hundred") { if (!cur || cur >= 100) return null; cur *= 100; last = "hundred"; }
    else if (w === "thousand" || w === "million") { if (!cur) return null; total += cur * (w === "thousand" ? 1e3 : 1e6); cur = 0; last = "thousand"; }
    else return null;
  }
  return total + cur;
}

function english(s) {
  const w = s.replace(/-/g, " ").split(/\s+/).filter(Boolean);
  // "<n> dollars and <m> cents", "<n> point <d d>", "<n> <currency>", or digits with words.
  let cur, i = w.findIndex((x) => wordCurrency(x) || (x === "us" && /^dollars?$/.test(w[w.indexOf(x) + 1] ?? "")));
  const num = (ws) => (ws.length === 1 && /^\d+(?:\.\d+)?$/.test(ws[0]) ? Number(ws[0]) : enNumber(ws));
  if (i < 0) { const p = w.indexOf("point"); if (p > 0) { const a = num(w.slice(0, p)), ds = w.slice(p + 1).map((x) => EN_ONES[x]); return a === null || !ds.length || ds.some((d) => d === undefined || d > 9) ? null : { value: Number(`${a}.${ds.join("")}`), currency: null }; } const v = num(w); return v === null ? null : { value: v, currency: null }; }
  const head = w.slice(0, i); let word = w[i], j = i + 1;
  if (word === "us") { word = `us ${w[j]}`; j++; }
  cur = wordCurrency(word);
  const a = num(head); if (a === null) return null;
  const rest = w.slice(j);
  if (!rest.length) return { value: a, currency: cur };
  if (rest[0] === "and") rest.shift();
  if (rest.at(-1) !== "cents" && rest.at(-1) !== "cent") return null;
  const c = num(rest.slice(0, -1)); if (c === null || c > 99) return null;
  return { value: Math.round((a + c / 100) * 100) / 100, currency: cur };
}

/** {value, currency} for an utterance that is one amount and nothing else, else null. currency: a code, "dollar", "¥" or null. */
export function saidAmount(text) {
  let s = String(text ?? "").normalize("NFKC").toLowerCase().trim().replace(/[。．.！!？?，,、；;：:"'“”‘’]+$/u, "").replace(/^[，,。\s]+/u, "").trim();
  if (!s) return null;
  if (/[a-z]/.test(s) && !/\p{Script=Han}/u.test(s)) {
    const sym = /^(us\$|hk\$|nt\$|s\$|a\$|c\$|\$|€|£|¥|₩)\s*/.exec(s);
    const r = english((sym ? s.slice(sym[0].length) : s).replace(/(\d),(?=\d{3}\b)/g, "$1"));
    if (!r) return null;
    const c = sym ? SYMBOL[sym[1]] : null;
    if (c && r.currency && !same(c, r.currency)) return null;
    return { value: r.value, currency: c ?? r.currency };
  }
  s = s.replace(/\s+/g, "").replace(/(\d)[,，](?=\d{3}(?!\d))/g, "$1");
  const sym = /^(us\$|hk\$|nt\$|s\$|a\$|c\$|\$|€|£|¥|￥|₩)/.exec(s);
  if (sym) s = s.slice(sym[1].length);
  const symCur = sym ? SYMBOL[sym[1]] : null;
  let r = null;
  const tail = /(人民币|人民幣|美元|美金|港币|港幣|港元|新台币|新臺幣|新台幣|台币|臺幣|台幣|新币|新幣|新加坡元|新元|澳元|澳币|澳幣|加元|加币|加幣|欧元|歐元|英镑|英鎊|日元|日圓|日幣|円|韩元|韓元|rmb|cny|usd|hkd|twd|sgd|aud|cad|eur|gbp|jpy|krw|dollars?)$/.exec(s);
  if (tail) { const v = hanDecimal(s.slice(0, -tail[1].length)); r = v === null ? null : { value: v, currency: wordCurrency(tail[1]) }; }
  else if (/[块塊元圆圓毛角分]/.test(s)) r = yuanJiaoFen(s);
  else { const v = hanDecimal(s); r = v === null ? null : { value: v, currency: null }; }
  if (!r || !(r.value > 0)) return null;
  if (symCur && r.currency && !same(symCur, r.currency)) return null;
  return { value: r.value, currency: symCur ?? r.currency };
}

// Can a currency word or symbol name this currency? "dollar" is any dollar; "¥" is yuan or yen.
function same(a, b) {
  if (!a || !b || a === b) return true;
  const fits = (x, y) => (x === "dollar" && (DOLLARS.has(y) || y === "dollar")) || (x === "¥" && (y === "CNY" || y === "JPY")) || (x === "$" && DOLLARS.has(y));
  return fits(a, b) || fits(b, a);
}

/** Does what was said confirm the amount asked about? Both value and (when said) currency must agree. */
export function confirmsAmount(said, asked) {
  if (!said || !asked || !Number.isFinite(asked.value)) return false;
  if (Math.abs(said.value - asked.value) > 0.004) return false;
  if (!said.currency) return true;
  if (!asked.currency || asked.currency === "?") return false;
  return same(said.currency, asked.currency);
}
