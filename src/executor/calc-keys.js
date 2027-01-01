// Windows Calculator's buttons by automation id. Its window ignores a background Escape, Return or Backspace
// (docs/windows-executor.md, "key"), so those keys press the button that does the same. A click described in words
// ("8 button", "CE") presses the button it names, without a picture and a vision call (about 4 s each, Windows test
// PC). The ids do not change with the display language. Anything not in the tables takes the normal route.
const WIN_CALC = /windowscalculator|calculatorapp(?:\.exe)?$|^calc(?:\.exe)?$|^calculator$|^计算器$|^計算機$/i;
const KEYS = { escape: "clearButton", esc: "clearButton", return: "equalButton", enter: "equalButton", backspace: "backSpaceButton", back_space: "backSpaceButton", delete: "clearEntryButton", del: "clearEntryButton" };
const WORDS = {
  "+": "plusButton", plus: "plusButton", add: "plusButton", 加: "plusButton", 加号: "plusButton",
  "-": "minusButton", "−": "minusButton", minus: "minusButton", subtract: "minusButton", 减: "minusButton", 减号: "minusButton",
  "*": "multiplyButton", "×": "multiplyButton", x: "multiplyButton", multiply: "multiplyButton", "multiply by": "multiplyButton", 乘: "multiplyButton", 乘号: "multiplyButton", 乘以: "multiplyButton",
  "/": "divideButton", "÷": "divideButton", divide: "divideButton", "divide by": "divideButton", 除: "divideButton", 除号: "divideButton", 除以: "divideButton",
  "=": "equalButton", equals: "equalButton", equal: "equalButton", 等于: "equalButton", 等号: "equalButton",
  c: "clearButton", clear: "clearButton", 清除: "clearButton", ce: "clearEntryButton", "clear entry": "clearEntryButton", 清除条目: "clearEntryButton",
};

/** The button id a key or a described click means in Windows Calculator, or null. */
export function calcButton(app, { key, words }) {
  if (!WIN_CALC.test(String(app ?? "").trim())) return null;
  if (key !== undefined) return KEYS[String(key).trim().toLowerCase()] ?? null;
  const w = String(words ?? "").trim().toLowerCase().replace(/^the\s+/, "").replace(/\s*(?:button|key|按钮|按键|键)$/, "").replace(/^(["'“”])(.+)["'“”]$/, "$2").trim();
  if (/^\d$/.test(w)) return `num${w}Button`;
  return Object.hasOwn(WORDS, w) ? WORDS[w] : null;
}

/** Presses that button of Windows Calculator: true when it did, false when this is no such key or the button is not shown. */
export async function pressCalc(x, app, what, { onPoint, signal } = {}) {
  const id = x.windowsInput ? calcButton(app, what) : null;
  if (!id || typeof x.elementCentre !== "function" || typeof x.clickPoint !== "function") return false;
  // Scientific mode shows one clear button at a time: C after a result, CE while a number is typed.
  const other = what.key !== undefined && id === "clearButton" ? "clearEntryButton" : null;
  const find = async () => (await x.elementCentre(app, { id })) ?? (other && (await x.elementCentre(app, { id: other })));
  let at = await find();
  // The helper finds elements in the last tree it read: none yet on a run's first action.
  if (!at && typeof x.ax === "function" && (await x.ax(app).then(() => true, () => false))) at = await find();
  if (!at) return false;
  signal?.throwIfAborted();
  await onPoint?.(at.point);
  signal?.throwIfAborted();
  await x.clickPoint(app, at.point);
  return true;
}
