// Calculator input guards (macOS and Windows):
// 1. singleEvalText: typing "12*34=\n" into Calculator evaluates twice (= then Return, producing 408*34=13872).
//    Collapse trailing = / newline combinations to a single "=" for Calculator only; other apps stay untouched.
// 2. calcPrecedenceRefusal: Windows Calculator defaults to Standard mode, which evaluates left-to-right without
//    operator precedence ("3+4*5=" -> 35 instead of 23) and ignores parentheses. Scientific mode obeys precedence.
import { evalCalcInstruction } from "./math-direct.js";
import { answerLang } from "./narrate.js";

const CALC_ID = /com\.apple\.calculator|windowscalculator|calculatorapp\.exe|^calc(?:\.exe)?$|^calculator(?:\.app)?$|^计算器$|^計算機$/i;
const WIN_CALC_ID = /windowscalculator|calculatorapp\.exe|^calc(?:\.exe)?$|^calculator$|^计算器$|^計算機$/i;
const SCI_DUMP = /\b(?:Scientific|openParenthesisButton|closeParenthesisButton|sinButton|cosButton|powerButton)\b|科学|科學/;
const CLEAR_PREFIX = /^(?:\\u001[bB]|\\x1[bB]|\\033|\\e|\x1b|escape|esc|ce|c)(?=[\d.(+-])/i;
const ARITH = /^[\d.\s+\-*/×÷^()=]+$/;
const LOW = new Set(["+", "-"]);
const HIGH = new Set(["*", "/", "×", "÷", "^"]);

/** Whether `app` or `id` names Calculator on macOS or Windows. */
export function isCalculator(app, id) {
  const fields = typeof app === "string" ? [app, id] : [id, app?.id, app?.open, app?.aumid, app?.image, app?.name, ...(app?.names ?? [])];
  return fields.some((s) => typeof s === "string" && CALC_ID.test(s.trim()));
}

/** Whether `app` or `id` names Windows Calculator. */
export function isWinCalculator(app, id) {
  const fields = [id, app?.id, app?.open, app?.aumid, app?.image, app?.name, ...(app?.names ?? [])];
  return fields.some((s) => typeof s === "string" && WIN_CALC_ID.test(s.trim()));
}

/** In Calculator, collapse trailing "=" and Return ("\n"/"\r") runs into one "=" so an expression evaluates once. */
export function singleEvalText(app, text) {
  if (typeof text !== "string" || !isCalculator(app)) return text;
  let t = text.replace(/^(?:Escape|Esc)(?=[\d.(+-])/i, "\x1b");
  if (/[\d)%]\s*=[\s\r\n=]+$/.test(t)) t = t.replace(/=[\s\r\n=]+$/, "=");
  else if (/[\d)%]\s*[\r\n]+$/.test(t)) t = t.replace(/\s*[\r\n]+$/, "=");
  return t;
}

/** Whether `text` is an arithmetic expression whose left-to-right evaluation differs from operator precedence. */
export function needsPrecedence(text) {
  const s = String(text ?? "").trim().replace(CLEAR_PREFIX, "").replace(/\s+/g, "").replace(/=+$/, "");
  if (!s || !ARITH.test(s) || !/\d/.test(s)) return false;
  if (/[()]/.test(s)) return /[+\-*/×÷^]/.test(s);
  let sawLow = false, prevNum = false;
  for (const ch of s) {
    if (/\d|\./.test(ch)) { prevNum = true; continue; }
    if (LOW.has(ch)) { if (prevNum) sawLow = true; prevNum = false; continue; }
    if (HIGH.has(ch)) { if (sawLow) return true; prevNum = false; }
  }
  return false;
}

/** Whether a Calculator accessibility dump shows Scientific mode. */
export const isScientificDump = (dump) => typeof dump === "string" && SCI_DUMP.test(dump);

const within = (p, ms) => { let t; return Promise.race([Promise.resolve(p).catch(() => null), new Promise((ok) => { t = setTimeout(ok, ms, null); })]).finally(() => clearTimeout(t)); };

/** Refusal when typing a mixed-precedence expression into Windows Calculator in Standard mode, else null. */
export async function calcPrecedenceRefusal(aim, app, id, text) {
  if (!isWinCalculator(app, id) || !needsPrecedence(text)) return null;
  const x = aim.run?.rt?.engine?.x;
  const dumps = x?.dumps;
  let dump = dumps?.get(id) ?? dumps?.get(app?.open) ?? dumps?.get(app?.id) ?? null;
  if (!dump && x?.ax) dump = await within(x.ax(app?.open ?? id), 1500);
  if (isScientificDump(dump)) return null;
  return `Windows Calculator is in Standard mode, which evaluates left-to-right without operator precedence (typing "${text}" gives the wrong answer). Either switch Calculator to Scientific mode (open the navigation menu and choose Scientific) or enter higher-precedence operations first (for example, multiply or divide before adding)`;
}

/**
 * Keeps `latest` (app -> newest state) in the order the states were read. One app can be in it under two names: a run
 * looked at "Calculator", typed under its app id, and the check below read the older "0" (test PC, 2027-01-01).
 */
export function newest(latest, app, state) { latest.delete(app); latest.set(app, state); }

const cleanNum = (raw) => {
  const s = String(raw ?? "").replace(/[,\s\u200e\u200f\u00a0]/g, "").replace(/[−–]/g, "-");
  return /^-?\d+(?:\.\d+)?$/.test(s) ? s : null;
};

/** Extract the displayed number from a macOS or Windows Calculator accessibility dump, or null. */
export function readCalculatorDisplay(state) {
  if (typeof state !== "string" || !state) return null;
  const winLine = /[^\n]*,\s*ID:\s*CalculatorResults\b/.exec(state)?.[0];
  if (winLine) {
    const m = /(?:Display is|显示为|顯示為)\s*([-−–]?\d[\d,\s\u200e\u200f\u00a0]*(?:\.\d+)?)/i.exec(winLine);
    return cleanNum(m?.[1]);
  }
  const macEdit = /Edit field,\s*Value:\s*([^\n]+)/.exec(state)?.[1];
  if (macEdit) return cleanNum(macEdit);
  const macDisp = /\b(?:Result|Main Display|Display)\b[^\n]*Value:\s*([^\n]+)/i.exec(state)?.[1];
  return macDisp ? cleanNum(macDisp) : null;
}

const hasDisplayNumber = (text, num) => {
  const normText = String(text ?? "").replace(/,/g, "").replace(/[−–]/g, "-");
  const esc = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\d.])${esc}(?![\\d.])`).test(normText);
};

/**
 * Verify a Calculator run's final answer against Calculator's actual display and the exact program value:
 * - If Calculator's display disagrees with the exact program value, fail honestly (never overwrite with program value).
 * - If the model's answer omitted/truncated the displayed number (e.g. "结果是"), fill the complete answer.
 */
export function settleCalcAnswer(run, text) {
  if (!run?.latest?.size) return null;
  let state = null; // the one read last, whichever name it was read under
  for (const [app, s] of run.latest) if (isCalculator(app)) state = s;
  const displayed = readCalculatorDisplay(state);
  if (displayed == null) return null;
  const said = run.said?.at(-1) ?? run.instruction ?? "";
  const expected = evalCalcInstruction(said)?.answer ?? null;
  if (expected == null) return null;
  const lang = answerLang(said, run.uiLang);
  if (displayed !== expected) {
    return {
      ok: false,
      text: lang === "zh-Hant" ? `計算機顯示的結果是 ${displayed}，與算式結果 ${expected} 不一致。`
        : lang === "zh-Hans" ? `计算器显示的结果是 ${displayed}，与算式结果 ${expected} 不一致。`
        : `Calculator shows ${displayed}, which does not match ${expected}.`,
      error: "calculator mismatch",
      speak: true,
    };
  }
  if (!hasDisplayNumber(text, displayed)) {
    return {
      ok: true,
      text: lang === "zh-Hant" ? `結果是 ${displayed}。` : lang === "zh-Hans" ? `结果是 ${displayed}。` : `The result is ${displayed}.`,
      fixed: true,
      speak: true,
    };
  }
  return null;
}
