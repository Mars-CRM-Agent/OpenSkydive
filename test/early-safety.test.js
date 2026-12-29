import { test } from "node:test";
import assert from "node:assert/strict";
import { EarlyActions, isConsole, leadApp } from "../src/agent/early.js";

const none = () => null;

// A runtime whose apps' accessibility text can change (a user typing), and fake timers for the hold.
function setup({ os = "win32", running = [], clock = { t: 0 } } = {}) {
  const calls = [], ax = new Map(), timers = [];
  const rt = {
    log: () => {}, run: (fn) => fn(),
    engine: {
      x: { client: { call: async (_op, { app }) => ({ pid: running.includes(app) ? 1 : 0 }) }, ax: async (app) => (ax.has(app) ? ax.get(app) : "window") },
      plan: async (plan) => { calls.push(["quit", plan.app]); return { ok: true }; },
    },
  };
  const fake = { setTimeout: (fn) => { const t = { fn }; timers.push(t); return t; }, clearTimeout: (t) => { t.cleared = true; } };
  const early = new EarlyActions(rt, { os, installed: none, launch: async (app) => calls.push(["open", app]), timers: fake, now: () => clock.t });
  const tick = async () => { for (const t of timers.splice(0)) if (!t.cleared) t.fn(); await new Promise((r) => setImmediate(r)); };
  return { early, calls, ax, tick, clock };
}

test("consoles are never opened from a partial", () => {
  for (const name of ["Terminal", "terminal", "cmd", "PowerShell", "pwsh", "wt", "Windows Terminal", "iTerm", "终端"]) assert.ok(isConsole(name), name);
  assert.equal(isConsole("Calculator"), false);
  assert.equal(leadApp("打开terminal", "win32", none), null);
  assert.equal(leadApp("打开终端", "darwin", none), null);
  assert.equal(leadApp("open Terminal", "darwin", none), null);
  assert.equal(leadApp("打开计算器", "win32", none).app, "Calculator");
});

test("打开 temu 后台: the misheard partials open nothing", async () => {
  const { early, calls, tick } = setup();
  const seq = ["打开te", "打开term", "打开terminal", "打开temu", "打开temu后台"].map((t) => early.heard("k", t));
  await tick();
  assert.deepEqual(await Promise.all(seq), [null, null, null, null, null]);
  assert.deepEqual(calls, []);
});

test("a lead acts only after it held; a newer partial that changes it cancels it", async () => {
  const { early, calls, tick } = setup({ os: "darwin" });
  const first = early.heard("k", "打开相册");
  const second = early.heard("k", "打开备忘录"); // corrected before the hold ended
  await tick();
  assert.equal(await first, null);
  assert.deepEqual(await second, { app: "Notes" });
  assert.deepEqual(calls, [["open", "Notes"]]);
});

test("a later partial that no longer names the app undoes it; one still holding its words keeps it", async () => {
  const { early, calls, tick } = setup({ os: "darwin" });
  const p = early.heard("k", "open notes");
  await tick();
  assert.deepEqual(await p, { app: "Notes" });
  assert.deepEqual(await early.heard("k", "open notes please"), { app: "Notes" });
  assert.equal(await early.heard("k", "open nothing like that"), null);
  assert.deepEqual(calls, [["open", "Notes"], ["quit", "Notes"]]);
});

test("undo leaves a window the user touched, and an app that was already running", async () => {
  const { early, calls, ax, tick, clock } = setup({ os: "darwin" });
  const p = early.heard("a", "打开备忘录");
  await tick();
  await p;
  clock.t += 10_000; // the user had time to type into it
  ax.set("Notes", "window with the user's text");
  await early.undo("a", "dropped");
  assert.deepEqual(calls, [["open", "Notes"]]);
  const r = setup({ os: "darwin", running: ["Notes"] });
  const q = r.early.heard("b", "打开备忘录");
  await r.tick();
  await q;
  await r.early.undo("b", "dropped");
  assert.deepEqual(r.calls, [["open", "Notes"]]);
});

test("打开画图，不对，打开记事本: a correction heard while Paint opens, or just after, quits it though its window is still drawing", async () => {
  const { early, calls, ax, tick, clock } = setup();
  const p = early.heard("k", "打开画图");
  await tick();
  await p;
  ax.set("mspaint", "Paint still drawing its canvas"); // changed since the read at open, by itself
  clock.t += 200;
  assert.equal(await early.heard("k", "打开画图，不对"), null);
  const q = early.heard("k", "打开画图，不对，打开记事本");
  await tick();
  assert.deepEqual(await q, { app: "Notepad" });
  assert.deepEqual(calls, [["open", "mspaint"], ["quit", "mspaint"], ["open", "Notepad"]]);
});

test("a correction long after the window came up still keeps a window that changed", async () => {
  const { early, calls, ax, tick, clock } = setup();
  const p = early.heard("k", "打开画图");
  await tick();
  await p;
  clock.t += 3_001;
  ax.set("mspaint", "a drawing");
  assert.equal(await early.heard("k", "打开画图，不对"), null);
  assert.deepEqual(calls, [["open", "mspaint"]]);
});

test("打开计算器，不对: a quick correction never quits a Calculator that was open before the take", async () => {
  const { early, calls, tick, clock } = setup({ running: ["Calculator"] });
  const p = early.heard("c", "打开计算器");
  await tick();
  await p;
  clock.t += 200; // inside the window where a fresh app would be quit unchecked
  assert.equal(await early.heard("c", "打开计算器，不对"), null);
  const q = early.heard("c", "打开计算器，不对，打开 Edge");
  await tick();
  await q;
  assert.deepEqual(calls.filter(([op]) => op === "quit"), []);
});

test("a window that changes by itself right after it opens is still closed when the take is left out later", async () => {
  const { early, calls, ax, tick, clock } = setup();
  const p = early.heard("n", "打开记事本");
  await tick();
  await p;
  ax.set("Notepad", "Notepad restored its tabs"); // by itself, within the first seconds
  clock.t += 3_000;
  await tick(); // the window has settled: its text now is the untouched one
  clock.t += 3_000;
  await early.release(early.matching("打开记事本"), "the take was left out");
  assert.deepEqual(calls, [["open", "Notepad"], ["quit", "Notepad"]]);
});

test("an app whose window text could not be read at open is closed as before, a later read does not make it touched", async () => {
  const { early, calls, ax, tick, clock } = setup({ os: "darwin" });
  ax.set("Calculator", null);
  const p = early.heard("m", "打开计算器");
  await tick();
  await p;
  ax.set("Calculator", "Calculator 0");
  clock.t += 3_000;
  await tick();
  ax.set("Calculator", "Calculator 0, focused");
  clock.t += 3_000;
  await early.release(early.matching("打开计算器"), "the take was left out");
  assert.deepEqual(calls, [["open", "Calculator"], ["quit", "Calculator"]]);
});
