// Windows cold-start app inventory wait (aim.js, inventory.js) and Calculator Standard-mode
// operator precedence guard (calc-win.js, aim-rules.js, tools.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { AppInventory } from "../src/apps/inventory.js";
import { Aim } from "../src/agent/aim.js";
import { AppMemory } from "../src/apps/memory.js";
import { isWinCalculator, needsPrecedence, isScientificDump, singleEvalText, readCalculatorDisplay, settleCalcAnswer, newest } from "../src/agent/calc.js";
import { systemPromptFor, toPlan } from "../src/agent/tools.js";
import { fakeDesk } from "./fake-apps.js";

const CALC = { id: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", name: "计算器", names: ["计算器", "Calculator"], path: "", image: "", aumid: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", dock: false };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

function makeAim(apps, { os = "win32", dumps = new Map(), ax = null } = {}) {
  const logs = [];
  const run = { id: "r1", context: {}, said: [], rt: { engine: { x: { dumps, ...(ax && { ax }) } } } };
  const aim = new Aim(run, { apps, memory: new AppMemory(), os, desk: fakeDesk(), has: async () => false, log: (s) => logs.push(s) });
  return { aim, logs };
}

test("Windows cold start: open_app waits for the in-flight installed scan instead of returning not_found", async () => {
  const apps = new AppInventory({
    os: "win32",
    cacheFile: null,
    running: async () => ({ apps: [], front: null, dock: [] }),
    installed: async () => { await sleep(1600); return [CALC]; },
  });
  apps.warm();
  const { aim, logs } = makeAim(apps);
  await aim.begin("12 乘以 34 等于多少？");
  assert.equal(aim.list.length, 0, "begin timed out before the cold scan finished");
  const denied = await aim.check("open_app", { app: "Calculator" });
  assert.equal(denied, null, "check waited for the scan and found Calculator");
  assert.equal(apps.ready, true);
  assert.equal(aim.entry("Calculator")?.id, CALC.id);
  assert.ok(logs.some((l) => /waited \d+ ms for app list \(1 apps, ready=true\)/.test(l)));
});

test("Windows cold start: when the initial scan failed once, open_app re-reads once and finds the app", async () => {
  let calls = 0;
  const apps = new AppInventory({
    os: "win32",
    cacheFile: null,
    running: async () => ({ apps: [], front: null, dock: [] }),
    installed: async () => { calls++; if (calls === 1) throw new Error("timeout"); return [CALC]; },
  });
  await apps.installed({ wait: true });
  assert.equal(apps.ready, false);
  const { aim } = makeAim(apps);
  const denied = await aim.check("open_app", { app: "Calculator" });
  assert.equal(denied, null);
  assert.equal(calls, 2);
  assert.equal(apps.ready, true);
});

test("Windows cold start: if installed scan keeps failing, open_app is not falsely refused as not_found", async () => {
  const apps = new AppInventory({
    os: "win32",
    cacheFile: null,
    running: async () => ({ apps: [], front: null, dock: [] }),
    installed: async () => { throw new Error("powershell unavailable"); },
  });
  const { aim } = makeAim(apps);
  const denied = await aim.check("open_app", { app: "Calculator" });
  assert.equal(denied, null);
  assert.equal(apps.ready, false);
});

test("Windows warm inventory: genuinely missing app is still refused quickly", async () => {
  const apps = new AppInventory({
    os: "win32",
    cacheFile: null,
    running: async () => ({ apps: [], front: null, dock: [] }),
    installed: async () => [CALC],
  });
  await apps.warm();
  assert.equal(apps.ready, true);
  const { aim } = makeAim(apps);
  await aim.begin("打开不存在的应用");
  const t0 = Date.now();
  const denied = await aim.check("open_app", { app: "NoSuchAppXYZ" });
  const ms = Date.now() - t0;
  assert.match(denied ?? "", /no app here is "NoSuchAppXYZ"/);
  assert.ok(ms < 500, `expected fast refusal on warm inventory, took ${ms} ms`);
});

test("needsPrecedence detects expressions where Standard mode disagrees with operator precedence", () => {
  for (const s of ["3+4*5=", "Esc3+4*5=", "Escape3+4*5=", "\\u001b3+4*5=", "c3+4*5=", "10-2*3=", "2*3+4*5=", "(3+4)*5=", "10/(2+3)=", "3+4/2=", "3 + 4 × 5 ="]) {
    assert.equal(needsPrecedence(s), true, `expected true for ${s}`);
  }
  for (const s of ["12*34=", "Esc12*34=", "4*5+3=", "128*46-389=", "100-37=", "144/12=", "15*15=", "-3*4=", "1+2+3=", "hello world", ""]) {
    assert.equal(needsPrecedence(s), false, `expected false for ${s}`);
  }
});

test("isWinCalculator matches Calculator ids and names only", () => {
  assert.equal(isWinCalculator(CALC, "Calculator"), true);
  assert.equal(isWinCalculator(null, "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"), true);
  assert.equal(isWinCalculator(null, "计算器"), true);
  assert.equal(isWinCalculator(null, "calc.exe"), true);
  assert.equal(isWinCalculator({ id: "notepad.exe", name: "Notepad" }, "notepad.exe"), false);
});

test("Windows Calculator Standard mode refuses mixed-precedence type_text; Scientific mode and safe order pass", async () => {
  const apps = new AppInventory({
    os: "win32",
    cacheFile: null,
    running: async () => ({ apps: [], front: null, dock: [] }),
    installed: async () => [CALC],
  });
  await apps.warm();

  const stdDump = "Window: \"计算器\", App: CalculatorApp.exe.\n\t1 text 标准 计算器模式\n\t2 text Display is 0, ID: CalculatorResults";
  const sciDump = "Window: \"计算器\", App: CalculatorApp.exe.\n\t1 text 科学 计算器模式\n\t2 button 左括号, ID: openParenthesisButton";
  assert.equal(isScientificDump(stdDump), false);
  assert.equal(isScientificDump(sciDump), true);

  const std = makeAim(apps, { dumps: new Map([[CALC.id, stdDump]]) });
  await std.aim.begin("3 加 4 乘以 5 等于多少？");
  assert.match((await std.aim.check("type_text", { app: CALC.id, text: "3+4*5=" })) ?? "", /Standard mode.*left-to-right/i);
  assert.equal(await std.aim.check("type_text", { app: CALC.id, text: "4*5+3=" }), null, "precedence-safe order passes");
  assert.equal(await std.aim.check("type_text", { app: CALC.id, text: "12*34=" }), null, "single-operator expression passes");

  const sci = makeAim(apps, { dumps: new Map([[CALC.id, sciDump]]) });
  await sci.aim.begin("3 加 4 乘以 5 等于多少？");
  assert.equal(await sci.aim.check("type_text", { app: CALC.id, text: "3+4*5=" }), null, "Scientific mode passes");
  assert.equal(await sci.aim.check("type_text", { app: CALC.id, text: "(3+4)*5=" }), null, "parentheses pass in Scientific mode");

  const mac = makeAim(apps, { os: "darwin", dumps: new Map([[CALC.id, stdDump]]) });
  assert.equal(await mac.aim.check("type_text", { app: CALC.id, text: "3+4*5=" }), null, "macOS is unaffected");
  assert.match(systemPromptFor("win32"), /Standard mode evaluates left-to-right/);
});

test("Calculator type_text collapses trailing = and newline so an expression evaluates once on macOS and Windows", () => {
  for (const app of ["com.apple.calculator", "Calculator", "计算器", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "calc.exe"]) {
    assert.deepEqual(toPlan("type_text", { app, text: "12*34=\\n" }).plan.steps, [{ type: "12*34=" }], `${app} escaped \\n`);
    assert.deepEqual(toPlan("type_text", { app, text: "12*34=\n" }).plan.steps, [{ type: "12*34=" }], `${app} real newline`);
    assert.deepEqual(toPlan("type_text", { app, text: "12*34=\r\n" }).plan.steps, [{ type: "12*34=" }], `${app} CRLF`);
    assert.deepEqual(toPlan("type_text", { app, text: "12*34==\n" }).plan.steps, [{ type: "12*34=" }], `${app} double =`);
    assert.deepEqual(toPlan("type_text", { app, text: "12*34\n\n" }).plan.steps, [{ type: "12*34=" }], `${app} double newline`);
    assert.deepEqual(toPlan("type_text", { app, text: "12*34=" }).plan.steps, [{ type: "12*34=" }], `${app} single =`);
    assert.deepEqual(toPlan("type_text", { app, text: "Escape2*3+4*5=" }).plan.steps, [{ key: "escape" }, { type: "2*3+4*5=" }], `${app} literal Escape prefix`);
    assert.deepEqual(toPlan("type_text", { app, text: "Esc3+4*5=" }).plan.steps, [{ key: "escape" }, { type: "3+4*5=" }], `${app} literal Esc prefix`);
  }
  for (const app of ["com.apple.Notes", "notepad.exe", "WeChat", "Slack"]) {
    assert.equal(singleEvalText(app, "12*34=\n"), "12*34=\n", `${app} untouched`);
    assert.equal(singleEvalText(app, "Escape2*3="), "Escape2*3=", `${app} keeps Escape`);
    assert.deepEqual(toPlan("type_text", { app, text: "x=\\n" }).plan.steps, [{ type: "x=\n" }], `${app} keeps =\\n`);
  }
});

test("settleCalcAnswer fills truncated Calculator answers and reports display mismatches honestly", () => {
  const macState = "Window: \"Calculator\", App: Calculator.\n\t2 text Edit field, Value: 23";
  const winState = "Window: \"计算器\", App: CalculatorApp.exe.\n\t7 text Description: 显示为 23, ID: CalculatorResults";
  const winWrong = "Window: \"计算器\", App: CalculatorApp.exe.\n\t7 text Description: 显示为 35, ID: CalculatorResults";
  assert.equal(readCalculatorDisplay(macState), "23");
  assert.equal(readCalculatorDisplay(winState), "23");
  assert.equal(readCalculatorDisplay(winWrong), "35");
  const winComma = "Window: \"计算器\", App: CalculatorApp.exe.\n\t11 text Description: 显示为 5,888, ID: CalculatorResults";
  assert.equal(readCalculatorDisplay(winComma), "5888", "keeps thousands-separated numbers intact");
  const runComma = { instruction: "打开计算器算一下，128×46。", said: ["打开计算器算一下，128×46。"], latest: new Map([["Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", winComma]]) };
  assert.equal(settleCalcAnswer(runComma, "结果是 5,888。"), null, "thousands-separated display matches expected value");

  const runMac = { instruction: "用计算器算，3+4乘以5等于多少？", said: ["用计算器算，3+4乘以5等于多少？"], latest: new Map([["com.apple.calculator", macState]]) };
  assert.deepEqual(settleCalcAnswer(runMac, "结果是"), { ok: true, text: "结果是 23。", fixed: true, speak: true });
  assert.equal(settleCalcAnswer(runMac, "结果是 23。"), null, "complete answer left untouched");

  const runMismatch = { instruction: "用计算器算 3 加 4 乘以 5 等于多少？", said: ["用计算器算 3 加 4 乘以 5 等于多少？"], latest: new Map([["Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", winWrong]]) };
  const bad = settleCalcAnswer(runMismatch, "结果是 35。");
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "calculator mismatch");
  assert.match(bad.text, /35.*23/);
});

test("a Calculator looked at under one name and typed into under another is checked against its newest state", () => {
  const id = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", shows = (n) => `Window: "计算器", App: CalculatorApp.exe.\n\t7 text Description: 显示为 ${n}, ID: CalculatorResults`;
  const run = { instruction: "打开计算器，算99加1", said: ["打开计算器，算99加1"], latest: new Map() };
  newest(run.latest, id, shows("0")); // open_app
  newest(run.latest, "Calculator", shows("0")); // a look
  newest(run.latest, id, shows("100")); // type_text
  assert.equal(settleCalcAnswer(run, "结果是 100。"), null, "the right answer stands");
  newest(run.latest, "Calculator", shows("35"));
  assert.equal(settleCalcAnswer(run, "结果是 100。").ok, false, "a newer wrong display still fails the run");
  assert.equal(run.latest.get("Calculator"), shows("35"));
});
