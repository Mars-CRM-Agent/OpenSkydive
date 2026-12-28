// Windows Calculator defaults to Standard mode, which evaluates operations strictly left-to-right
// without operator precedence (typing "3+4*5=" produces 35, not 23) and ignores parentheses.
// Scientific mode evaluates expressions with standard operator precedence.
const CALC_ID = /windowscalculator|calculatorapp\.exe|^calc(?:\.exe)?$|^calculator$|^计算器$|^計算機$/i;
const SCI_DUMP = /\b(?:Scientific|openParenthesisButton|closeParenthesisButton|sinButton|cosButton|powerButton)\b|科学|科學/;
const ARITH = /^[\d.\s+\-*/×÷^()=]+$/;
const LOW = new Set(["+", "-"]);
const HIGH = new Set(["*", "/", "×", "÷", "^"]);

/** Whether `app` or `id` names Windows Calculator. */
export function isWinCalculator(app, id) {
  const fields = [id, app?.id, app?.open, app?.aumid, app?.image, app?.name, ...(app?.names ?? [])];
  return fields.some((s) => typeof s === "string" && CALC_ID.test(s.trim()));
}

/** Whether `text` is an arithmetic expression whose left-to-right evaluation differs from operator precedence. */
export function needsPrecedence(text) {
  const s = String(text ?? "").replace(/\s+/g, "").replace(/=+$/, "");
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
