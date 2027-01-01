import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/engine.js";
import { calcButton } from "../src/executor/calc-keys.js";

const CALC = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";

// A Windows executor whose Calculator shows `ids`, found only once its tree was read, as the helper does.
function calc(ids, { read = true, windowsInput = true } = {}) {
  const did = [];
  let known = read;
  return { did, x: {
    windowsInput,
    ax: async () => { did.push("ax"); known = true; return "tree"; },
    elementCentre: async (_, { id }) => (known && ids.includes(id) ? { point: [ids.indexOf(id), 5] } : null),
    clickPoint: async (_, p) => { did.push(`press ${ids[p[0]]}`); return "ok"; },
    key: async (_, k) => { did.push(`key ${k}`); throw new Error("needs-focus: XAML windows ignore background key presses"); },
    frame: async () => { did.push("frame"); return Buffer.alloc(0); },
    click: async (_, p) => { did.push(`click ${p}`); },
  } };
}
const vision = { locate: async () => ({ point: [1, 2], ms: 1, raw: "" }) };
const plan = (x, step, hooks) => new Engine(x, vision).plan({ app: CALC, steps: [step], state: "none" }, hooks);

test("Escape and Return press Calculator's own buttons", async () => {
  const c = calc(["clearButton", "equalButton"]);
  assert.equal((await plan(c.x, { key: "Escape" })).ok, true);
  assert.equal((await plan(c.x, { key: "Return" })).ok, true);
  assert.deepEqual(c.did.filter((d) => d !== "ax"), ["press clearButton", "press equalButton"]);
});

test("the tree is read once when the helper knows no element yet; CE stands in where C is not shown", async () => {
  const c = calc(["clearEntryButton"], { read: false });
  assert.equal((await plan(c.x, { key: "esc" })).ok, true);
  assert.equal(c.did.find((d) => d.startsWith("press")), "press clearEntryButton");
});

test("a described button is pressed with no picture, and the HUD gets its point", async () => {
  const c = calc(["num8Button"]), steps = [];
  const r = await plan(c.x, { locate_click: "8 button" }, { onStep: (s) => steps.push(s) });
  assert.equal(r.ok, true);
  assert.deepEqual(c.did.filter((d) => d !== "ax"), ["press num8Button"]);
  assert.deepEqual(steps, [{ app: CALC, action: "click", at: [0, 5], label: "8 button" }]);
});

test("anything else takes the normal route: another key, unknown words, a button not shown, another app, macOS", async () => {
  const c = calc(["num8Button"]);
  assert.equal((await plan(c.x, { key: "ctrl+c" })).ok, false);
  assert.ok(c.did.includes("key ctrl+c"));
  for (const words of ["the history button", "9 button"]) {
    const d = calc(["num8Button"]);
    await plan(d.x, { locate_click: words });
    assert.ok(d.did.includes("click 1,2"), words);
  }
  const mac = calc(["num8Button"], { windowsInput: false });
  await plan(mac.x, { locate_click: "8 button" });
  assert.ok(mac.did.includes("click 1,2"));
  assert.equal(calcButton("notepad.exe", { key: "Escape" }), null);
  assert.equal(calcButton("Calculator Plus", { key: "Escape" }), null);
});

test("the words a planner uses for the buttons", () => {
  const id = (words) => calcButton("Calculator", { words });
  assert.deepEqual(["8", "the 8 button", "“8” key", "=", "= button", "CE button", "C", "×", "multiply", "乘以", "等于按钮", "constructor", "88"].map(id),
    ["num8Button", "num8Button", "num8Button", "equalButton", "equalButton", "clearEntryButton", "clearButton", "multiplyButton", "multiplyButton", "multiplyButton", "equalButton", null, null]);
});
