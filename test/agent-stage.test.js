// Voice tasks work in front, everything else in the background (src/agent/stage.js, founder 2026-12-24): a spoken
// instruction brings the app of each step up before it; typed runs and outside agents never raise anything; the
// user switching away keeps the run in the background until they speak again; high-risk apps are never raised.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { RunManager } from "../src/agent/runs.js";
import { Stage, isApp, spoken, stagedGate } from "../src/agent/stage.js";
import { showOpened } from "../src/agent/front.js";
import { AgentRun } from "../src/agent/loop.js";
import { aimRun } from "../src/agent/aim.js";
import { voiceStart } from "../src/agent/steer.js";
import { Thread } from "../src/agent/thread.js";
import { AppMemory } from "../src/apps/memory.js";
import { fakeDesk, inventory } from "./fake-apps.js";
import { parseFront } from "../src/executor/front-win.js";
import { Engine } from "../src/engine.js";

const CALC = "com.apple.calculator";

// A desktop: which app is in front, what was raised, and the user's own switches.
function desk(front = { name: "Finder", bundle: "com.apple.finder" }) {
  const d = { now: front, raised: [], logs: [] };
  d.deps = {
    front: async () => d.now,
    raise: async (app) => { d.raised.push(app); d.now = { name: app, bundle: app }; },
    highRisk: async (app) => (/terminal|1password|keychain/i.test(app) ? { kind: "password" } : null),
    log: (s) => d.logs.push(s),
    settle: async () => {},
  };
  return d;
}

test("only words that came by voice are spoken", () => {
  assert.equal(spoken({ input: "voice" }), true);
  assert.equal(spoken({ input: "typed" }), false);
  assert.equal(spoken(undefined), false);
});

test("a voice step brings its app up first; one already in front is left alone", async () => {
  const d = desk();
  const s = new Stage(d.deps);
  await s.before("open_app", { app: "Calculator" });
  await s.before("click", { app: "Calculator", element: 3 });
  assert.deepEqual(d.raised, ["Calculator"], "raised once, then it stays in front");
  await s.before("observe", { app: "TextEdit" });
  assert.deepEqual(d.raised, ["Calculator", "TextEdit"], "the next app the task works in comes up too");
});

test("tools without an app, and high-risk apps, never raise anything", async () => {
  const d = desk();
  const s = new Stage(d.deps);
  await s.before("open_settings", {});
  await s.before("product_docs", { app: "Calculator" });
  await s.before("observe", { app: "Terminal" });
  await s.before("observe", { app: "1Password" });
  assert.deepEqual(d.raised, []);
});

test("the user switching away keeps the run in the background until they speak again", async () => {
  const d = desk();
  const s = new Stage(d.deps);
  await s.before("click", { app: "Calculator", element: 1 });
  d.now = { name: "Safari", bundle: "com.apple.safari" }; // the user went to Safari themselves
  await s.before("click", { app: "Calculator", element: 2 });
  await s.before("observe", { app: "Notes" });
  assert.deepEqual(d.raised, ["Calculator"], "nothing taken back");
  assert.ok(s.yielded);
  assert.match(d.logs.join("\n"), /switched to Safari/);
  s.arm(); // a voice steer
  await s.before("click", { app: "Calculator", element: 3 });
  assert.deepEqual(d.raised, ["Calculator", "Calculator"]);
});

test("OpenSkydive's own bar in front is not the user switching away", async () => {
  const d = desk();
  const s = new Stage(d.deps);
  await s.before("click", { app: "Calculator", element: 1 });
  d.now = { name: "OpenSkydive", bundle: "fun.brezza.openskydive.app" };
  await s.before("click", { app: "Calculator", element: 2 });
  assert.equal(s.yielded, false);
  assert.deepEqual(d.raised, ["Calculator", "Calculator"]);
});

test("a raise that fails never fails the step", async () => {
  const s = new Stage({ front: async () => null, raise: async () => { throw new Error("no window"); }, highRisk: async () => null, log() {} });
  assert.equal(await s.before("click", { app: "Calculator", element: 1 }), null);
});

test("app names match by display name, bundle id or Windows image", () => {
  assert.ok(isApp({ name: "Calculator", bundle: "com.apple.calculator" }, "com.apple.calculator"));
  assert.ok(isApp({ name: "Calculator", bundle: "com.apple.calculator" }, "Calculator"));
  assert.ok(isApp({ name: "CalculatorApp", exe: "CalculatorApp.exe" }, "calculatorapp.exe"));
  assert.ok(!isApp({ name: "Safari" }, "Calculator"));
  assert.deepEqual(parseFront("123|456|notepad\r"), { hwnd: 123, pid: 456, name: "notepad", exe: "notepad.exe" });
  assert.equal(parseFront("0|0|"), null);
});

test("the stage gate keeps any other gate's verdict, and shows nothing for a refused step", async () => {
  const d = desk();
  const g = stagedGate(new Stage(d.deps), async () => "denied");
  assert.equal(await g("click", { app: "Calculator", element: 1 }), "denied");
  assert.deepEqual(d.raised, []);
  assert.equal(await stagedGate(new Stage(d.deps), async () => null)("click", { app: "Calculator", element: 1 }), null);
  assert.deepEqual(d.raised, ["Calculator"]);
});

// Put together in the order runs.js uses: aim.js first, whose refusals the stage then waits for.
test("a spoken task never brings up an app the user did not name", async () => {
  const src = readFileSync(new URL("../src/agent/runs.js", import.meta.url), "utf8");
  assert.ok(src.indexOf("    aimRun(run,") > 0 && src.indexOf("    aimRun(run,") < src.indexOf("    voiceStart(run,"), "runs.js puts aim.js in before the stage");
  const d = desk(), seen = fakeDesk(), CHROME = "com.google.Chrome";
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "r1", instruction: "打开微信", brain: new ScriptBrain([{ calls: [tc("a", "open_app", { app: CHROME })] }, { text: "NOT DONE: no." }]), rt, emit: () => {}, thread: new Thread(), context: { input: "voice" } });
  aimRun(run, { apps: inventory(), memory: new AppMemory(), os: "darwin", desk: seen, show: async (a) => ({ ok: true, now: a.name, ms: 1 }), has: async () => false, browser: async () => ({ app: CHROME }), full: async () => ({ full: false, fills: false }) });
  voiceStart(run, run.context, d.deps);
  await run.start();
  assert.ok(!d.raised.includes(CHROME), `raised: ${d.raised}`);
});

function manager(planner, d) {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m", contextTokens: 32768 };
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  return new RunManager(rt, { planner: () => planner, stage: () => d.deps });
}
const typeTurn = (id) => ({ calls: [tc(id, "type_text", { app: CALC, text: "42" })] });
const lookTurn = (id) => ({ calls: [tc(id, "observe", { app: CALC, screenshot: true })] });

test("a spoken run shows its app in front; a typed one stays in the background", async () => {
  const d = desk();
  const voice = manager(new ScriptBrain([typeTurn("a"), lookTurn("v"), { text: "Typed 42." }]), d);
  await voice.start("type 42", { context: { input: "voice" } }).closed;
  assert.deepEqual(d.raised, [CALC]);
  const d2 = desk();
  const typed = manager(new ScriptBrain([typeTurn("a"), lookTurn("v"), { text: "Typed 42." }]), d2);
  const r = typed.start("type 42");
  await r.closed;
  assert.deepEqual(d2.raised, [], "typed instructions keep working in the background");
  assert.equal(r.stage, undefined);
});

test("a voice follow-up to a finished typed run is shown in front", async () => {
  const d = desk();
  const runs = manager(new ScriptBrain([typeTurn("a"), lookTurn("v"), { text: "Typed 42." }, typeTurn("b"), lookTurn("w"), { text: "Again." }]), d);
  const r1 = runs.start("type 42");
  await r1.closed;
  assert.deepEqual(d.raised, []);
  const r2 = runs.steer(r1.id, "again", { input: "voice" });
  await r2.closed;
  assert.deepEqual(d.raised, [CALC]);
});

test("a task an outside app hands over never comes to the front at its end", async () => {
  const d = desk();
  let raised = 0;
  const run = { external: true, said: ["打开计算器"], verifier: { launched: "Calculator", acted: false }, rt: { run: async () => { raised++; }, engine: {} } };
  assert.equal(await showOpened(run), null);
  assert.equal(raised, 0);
  assert.deepEqual(d.raised, []);
});

test("a generic browser brings up the browser the tool acts on, not the word", async () => {
  const d = desk();
  const asked = [];
  const stage = new Stage({ ...d.deps, resolve: async (name, app) => { asked.push([name, app]); return /^(browser|浏览器)$/.test(app) ? "Safari" : app; } });
  await stage.before("open_app", { app: "browser", search: "weather" });
  assert.deepEqual(d.raised, ["Safari"]);
  assert.deepEqual(asked, [["open_app", "browser"]]);
  await stage.before("observe", { app: "浏览器" }); // Safari is in front now: nothing more to raise
  assert.deepEqual(d.raised, ["Safari"]);
  assert.equal(d.logs.length, 0);
  const none = new Stage({ ...desk().deps, resolve: async () => null });
  assert.equal(await none.before("open_app", { app: "browser" }), null); // nothing resolved: nothing raised
});
