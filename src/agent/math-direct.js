// Direct exact arithmetic answers (no Calculator opened, no LLM mental math, no eval).
// Handles pure arithmetic questions (+, -, *, /, parentheses, precedence, decimals, percentages,
// squares/small integer powers, big integers) on both voice and typed paths. Any request that names
// Calculator or another app, asks to type/fill/write somewhere, or contains units/word-problem words
// returns null so the planner handles it as before.
import { randomUUID } from "node:crypto";
import { withContext } from "./thread.js";
import { answerLang } from "./narrate.js";

const APP_OR_ACTION = /计算器|計算機|\bcalculator\b|\bcalc\b|打开|开启|启动|切到|切换|写到|写入|填入|填到|填进|输入|打到|发给|发送|复制|粘贴|备忘录|记事本|微信|表格|单元格|浏览器|画|图|\b(?:open|launch|switch|type|write|enter|put|fill|paste|copy|send|notepad|notes|excel|word|browser|draw)\b/i;
const UNIT_OR_WORD = /美元|人民币|欧元|英镑|日元|港币|元|块|毛|千米|公里|厘米|毫米|微米|米|英寸|英尺|寸|尺|千克|公斤|斤|两|克|磅|盎司|升|毫升|摄氏|华氏|度|小时|分钟|秒|年|月|周|星期|天|面积|周长|体积|速度|距离|时间|汇率|折合|换算|苹果|香蕉|方程|\b(?:km|cm|mm|kg|lb|oz|usd|cny|eur|gbp|mph|kph|celsius|fahrenheit|hours?|minutes?|seconds?|days?|years?|months?|weeks?|to)\b/i;

const LEAD = /^(?:请问|請問|请帮我|請幫我|帮我|幫我|请|請|给我|給我|麻烦|麻煩|算一下|计算一下|計算一下|算一算|求一下|求|计算|計算|算|what(?:'s| is)|calculate|compute|evaluate|how much is)[,，:：\s]*/i;
const TRAIL = /(?:\s*(?:等于多少|等於多少|等于几|等於幾|是多少|是几|是幾|得多少|得几|得幾|结果是多少|結果是多少|结果是几|結果是幾|等于|等於|是|得|=|\?|？|。|!|！|呀|呢|啊|吗|嗎))+\s*$/;
const MAX_EXP = 100;
const MAX_DEC = 10;

const zhOf = (s) => /[\u3400-\u9fff]/.test(s);
const abs = (n) => (n < 0n ? -n : n);
const gcd = (a, b) => { let x = abs(a), y = abs(b); while (y) { const t = x % y; x = y; y = t; } return x || 1n; };
const rat = (n, d = 1n) => {
  if (d === 0n) return null;
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
};
const add = (a, b) => rat(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a, b) => rat(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a, b) => rat(a.n * b.n, a.d * b.d);
const div = (a, b) => (b.n === 0n ? null : rat(a.n * b.d, a.d * b.n));
const pow = (a, b) => {
  if (b.d !== 1n || b.n < 0n || b.n > BigInt(MAX_EXP)) return null;
  const e = b.n;
  return rat(a.n ** e, a.d ** e);
};

function parseDecimal(s) {
  const clean = s.replace(/,/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return null;
  const [intPart, frac = ""] = clean.split(".");
  return rat(BigInt(intPart + frac), 10n ** BigInt(frac.length));
}

function formatRat(r) {
  const neg = r.n < 0n ? "-" : "";
  const n = abs(r.n), d = r.d;
  const q = n / d, rem = n % d;
  if (rem === 0n) return `${neg}${q}`;
  // Check if terminating decimal (d only has factors 2 and 5) up to 20 digits.
  let t = d, c2 = 0, c5 = 0;
  while (t % 2n === 0n) { t /= 2n; c2++; }
  while (t % 5n === 0n) { t /= 5n; c5++; }
  const maxDigits = t === 1n ? Math.min(Math.max(c2, c5), 20) : MAX_DEC;
  const scale = 10n ** BigInt(maxDigits);
  // Half-up rounding at maxDigits.
  const scaled = (n * scale * 2n + d) / (d * 2n);
  const intOut = scaled / scale;
  const fracOut = (scaled % scale).toString().padStart(maxDigits, "0").replace(/0+$/, "");
  return fracOut ? `${neg}${intOut}.${fracOut}` : `${neg}${intOut}`;
}

const ZH_DIG = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const ZH_SMALL = { 十: 10, 百: 100, 千: 1000 };
const ZH_NUM_RE = /[零〇一二两兩三四五六七八九十百千万萬亿億]+(?:点[零〇一二三四五六七八九]+)?/g;

function zhToNum(s) {
  const [intStr, fracStr] = s.split("点");
  let total = 0n, sec = 0n, num = 0n, hasNum = false;
  for (const ch of intStr) {
    if (ch in ZH_DIG) { num = BigInt(ZH_DIG[ch]); hasNum = true; continue; }
    if (ch in ZH_SMALL) {
      const unit = BigInt(ZH_SMALL[ch]);
      sec += (hasNum ? num : (ch === "十" ? 1n : 0n)) * unit;
      num = 0n; hasNum = false; continue;
    }
    if (ch === "万" || ch === "萬") { total += (sec + num) * 10000n; sec = 0n; num = 0n; hasNum = false; continue; }
    if (ch === "亿" || ch === "億") { total += (sec + num) * 100000000n; sec = 0n; num = 0n; hasNum = false; continue; }
    return null;
  }
  const intVal = (total + sec + num).toString();
  if (!fracStr) return intVal;
  let frac = "";
  for (const ch of fracStr) { if (!(ch in ZH_DIG)) return null; frac += String(ZH_DIG[ch]); }
  return `${intVal}.${frac}`;
}

function normalize(raw) {
  let s = String(raw ?? "").trim();
  if (!s || s.length > 200 || APP_OR_ACTION.test(s) || UNIT_OR_WORD.test(s)) return null;
  // Strip repeated leading/trailing question wrappers.
  for (let prev = ""; prev !== s;) { prev = s; s = s.replace(LEAD, "").replace(TRAIL, "").trim(); }
  if (!s) return null;
  // Normalize Chinese & English math phrasing into tokens.
  s = s
    .replace(/百分之\s*([零〇一二两兩三四五六七八九十百千万萬亿億\d.,]+)/g, "($1%)")
    .replace(ZH_NUM_RE, (m) => zhToNum(m) ?? m)
    .replace(/([)%\d])\s*的\s*(\d+(?:\.\d+)?%|\(\d+(?:\.\d+)?%\))/g, "$1 * $2")
    .replace(/(\d+(?:\.\d+)?%)\s+of\s+/gi, "$1 * ")
    .replace(/的\s*平方|平方|\bsquared\b/gi, "^2")
    .replace(/的\s*立方|立方|\bcubed\b/gi, "^3")
    .replace(/的\s*(\d+)\s*次方/g, "^$1")
    .replace(/左括号|（/g, "(")
    .replace(/右括号|反括号|括回|）/g, ")")
    .replace(/加上|加|\bplus\b|＋/gi, "+")
    .replace(/减去|减|\bminus\b|－|−/gi, "-")
    .replace(/乘以|乘上|乘|\bmultiplied\s+by\b|\btimes\b|×|✕|✖/gi, "*")
    .replace(/除以|除|\bdivided\s+by\b|÷/gi, "/");
  // Resolve symmetric Chinese "括号" pairs into "(" and ")".
  let depth = 0, out = "";
  for (let i = 0; i < s.length;) {
    if (s.startsWith("括号", i)) {
      const prev = out.trimEnd().at(-1) ?? "";
      if (depth > 0 && /[\d)%]/.test(prev)) { out += ")"; depth--; }
      else { out += "("; depth++; }
      i += 2;
    } else {
      if (s[i] === "(") depth++;
      else if (s[i] === ")") depth = Math.max(0, depth - 1);
      out += s[i++];
    }
  }
  return out.trim();
}

function tokenize(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/\d/.test(ch)) {
      let j = i;
      while (j < expr.length && /[\d.,]/.test(expr[j])) j++;
      const val = parseDecimal(expr.slice(i, j));
      if (!val) return null;
      tokens.push({ type: "num", val });
      i = j; continue;
    }
    if ("+-*/^()%".includes(ch)) { tokens.push({ type: ch }); i++; continue; }
    return null; // Any leftover word or unknown symbol aborts cleanly.
  }
  return tokens;
}

/** Parse and evaluate a pure arithmetic question, returning { expr, answer, text, lang } or null. */
export function directMath(instruction, { uiLang } = {}) {
  const expr = normalize(instruction);
  if (!expr) return null;
  const tokens = tokenize(expr);
  if (!tokens || tokens.length < 2) return null;
  const hasOp = tokens.some((t) => "+-*/^%".includes(t.type));
  if (!hasOp) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];

  function parseExpr() {
    let left = parseTerm();
    if (!left) return null;
    while (peek()?.type === "+" || peek()?.type === "-") {
      const op = take().type, right = parseTerm();
      if (!right) return null;
      left = op === "+" ? add(left, right) : sub(left, right);
      if (!left) return null;
    }
    return left;
  }
  function parseTerm() {
    let left = parsePower();
    if (!left) return null;
    while (peek()?.type === "*" || peek()?.type === "/") {
      const op = take().type, right = parsePower();
      if (!right) return null;
      left = op === "*" ? mul(left, right) : div(left, right);
      if (!left) return null;
    }
    return left;
  }
  function parsePower() {
    let left = parseUnary();
    if (!left) return null;
    if (peek()?.type === "^") {
      take();
      const right = parsePower();
      if (!right) return null;
      left = pow(left, right);
    }
    return left;
  }
  function parseUnary() {
    if (peek()?.type === "+") { take(); return parseUnary(); }
    if (peek()?.type === "-") { take(); const v = parseUnary(); return v ? rat(-v.n, v.d) : null; }
    return parsePostfix();
  }
  function parsePostfix() {
    let val = parsePrimary();
    if (!val) return null;
    while (peek()?.type === "%") { take(); val = div(val, rat(100n)); }
    return val;
  }
  function parsePrimary() {
    const t = peek();
    if (!t) return null;
    if (t.type === "num") { take(); return t.val; }
    if (t.type === "(") {
      take();
      const v = parseExpr();
      if (!v || peek()?.type !== ")") return null;
      take();
      return v;
    }
    return null;
  }

  const val = parseExpr();
  if (!val || pos !== tokens.length) return null;
  const answer = formatRat(val);
  const lang = answerLang(instruction, uiLang);
  const text = lang === "zh-Hant" ? `結果是 ${answer}。` : lang === "zh-Hans" ? `结果是 ${answer}。` : `${answer}.`;
  return { expr, answer, text, lang };
}

const CALC_LEAD = /^(?:请|帮我|请帮我|麻烦)?\s*(?:用|打开|开启|在)\s*(?:计算器|計算機|\bcalculator\b|\bcalc\b)\s*(?:里|中|上)?\s*(?:来|去)?\s*(?:算一下|计算一下|算一算|算|计算|求)?[,，:：\s]*|^(?:please\s+)?(?:use|open|in)\s+(?:the\s+)?(?:calculator|calc)\s*(?:to\s+)?(?:compute|calculate|evaluate|solve)?[,:\s]*/i;

/** Evaluate an arithmetic instruction that explicitly asked for Calculator (used to verify Calculator display). */
export function evalCalcInstruction(instruction) {
  const s = String(instruction ?? "").trim().replace(CALC_LEAD, "").trim();
  if (!s || s === String(instruction ?? "").trim()) return null;
  return directMath(s);
}

/** Direct arithmetic run: computes exact answer without opening Calculator or calling a planner. */
export function mathRun(runs, instruction, { context, thread = "continue", speak = false, uiLang } = {}) {
  if (!runs.rt?.apps || context?.point) return null;
  const solved = directMath(instruction, { uiLang });
  if (!solved) return null;
  const prev = runs.active;
  if (prev && !prev.result) prev.stop();
  const run = new MathRun({ id: randomUUID(), instruction, context, thread: runs.threads.pick(thread), rt: runs.rt, emit: (e) => runs.publish(e), solved, uiLang });
  Object.assign(run, { speak: !!speak, next: (text, ctx) => runs.start(text, { context: ctx, thread: "same", speak, uiLang }) });
  runs.runs.set(run.id, run);
  runs.active = run;
  runs.lines?.supersede?.(run.id);
  run.closed = new Promise((r) => setTimeout(r, 0)).then(() => prev?.closed).catch(() => {}).then(() => run.start())
    .then(() => { try { run.thread.save?.(run.thread); } catch { /* best effort */ } run.release(); });
  return run;
}

class MathRun {
  constructor({ id, instruction, context, thread, rt, emit, solved, uiLang }) {
    Object.assign(this, { id, instruction, context, thread, threadId: thread.id, rt, solved, uiLang, provider: undefined, direct: true, said: [instruction], result: null });
    this.emit = (ev) => emit({ ...ev, run_id: id, t: Date.now() });
  }
  async start() {
    const t0 = Date.now(), t = this.thread, { text, expr, answer } = this.solved;
    t.busy = true; t.lastActive = t0; t.activate?.();
    t.push({ role: "user", content: withContext(this.instruction, this.context) }, { kind: "instruction", run: this.id });
    t.push({ role: "assistant", content: text }, { kind: "answer", run: this.id });
    t.busy = false; t.lastActive = Date.now();
    const ms = Date.now() - t0;
    this.rt.log?.(`math: direct ${expr} = ${answer} (${ms} ms)`);
    this.result = { ok: true, text, state: "done", turns: 0, tool_calls: 0, ms };
    this.emit({ type: "final", ok: true, text, lang: this.solved.lang, turns: 0, tool_calls: 0, ms, thread_id: this.threadId });
    this.emit({ type: "status", state: "done" });
    return this.result;
  }
  steer(text, context) { this.closed?.then(() => this.next?.(text, context)).catch((e) => this.rt.log?.(`math: ${e.message}`)); }
  stop() {}
  release() { this.thread = null; }
}
