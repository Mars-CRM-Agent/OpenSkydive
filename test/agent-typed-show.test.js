// A typed run shows the apps it works in without taking the front (src/agent/typed-show.js): macOS before the first
// step in each app, Windows when the run ends; spoken runs, outside agents' runs and high-risk apps are left alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TypedShow, typedShowOn, typedStart, workedApp } from "../src/agent/typed-show.js";

const mac = { os: "darwin", env: {} }, win = { os: "win32", env: {} };
const fakeRun = (extra = {}) => ({ gate: null, rt: { log: () => {} }, start: async () => "done", ...extra });
const noRisk = async () => null;

test("on by default; config or env turns it off", () => {
  assert.equal(typedShowOn({}, {}), true);
  assert.equal(typedShowOn({ typedShow: false }, {}), false);
  assert.equal(typedShowOn({}, { OPENSKYDIVE_TYPED_SHOW: "0" }), false);
  assert.equal(typedShowOn({ typedShow: false }, { OPENSKYDIVE_TYPED_SHOW: "1" }), true);
});

test("the app a step works in: args.app for app tools, the fixed app for native tools, none for open_app", () => {
  assert.equal(workedApp("click", { app: " Finder " }), "Finder");
  assert.equal(workedApp("keynote", { action: "update_chart" }), "Keynote");
  assert.equal(workedApp("quicktime", { action: "seek" }), "QuickTime Player");
  assert.equal(workedApp("open_app", { app: "Notes" }), "");
  assert.equal(workedApp("files", { action: "rename", path: "/tmp/x" }), "");
});

test("macOS: each app is shown once, before its first step, and the run's own gate still decides", async () => {
  const shown = [];
  const run = fakeRun({ gate: async (name) => (name === "click" ? "denied" : null) });
  typedStart(run, {}, {}, { show: async (app) => { shown.push(app); return "unhid"; }, highRisk: noRisk }, mac);
  assert.equal(await run.gate("keynote", { action: "update_chart" }), null);
  await run.gate("keynote", { action: "update_chart", legend: false });
  assert.equal(await run.gate("click", { app: "Finder" }), "denied");
  await run.gate("files", { action: "rename", path: "/tmp/x" });
  assert.deepEqual(shown, ["Keynote", "Finder"]);
});

test("Windows: nothing is shown during the run; every app worked in is shown once when it ends", async () => {
  const shown = [];
  let ended = false;
  const run = fakeRun({ start: async () => { ended = true; return "done"; } });
  typedStart(run, {}, {}, { show: async (app) => { assert.ok(ended, "shown before the run ended"); shown.push(app); return "restored"; }, highRisk: noRisk }, win);
  await run.gate("click", { app: "notepad.exe" });
  await run.gate("type_text", { app: "notepad.exe", text: "hi" });
  await run.gate("observe", { app: "Calculator" });
  assert.deepEqual(shown, []);
  assert.equal(await run.start(), "done");
  assert.deepEqual(shown, ["notepad.exe", "Calculator"]);
});

test("Windows: a run that fails still shows its apps, and the failure still reaches the caller", async () => {
  const shown = [];
  const run = fakeRun({ start: async () => { throw new Error("planner down"); } });
  typedStart(run, {}, {}, { show: async (app) => { shown.push(app); return "restored"; }, highRisk: noRisk }, win);
  await run.gate("click", { app: "notepad.exe" });
  await assert.rejects(run.start(), /planner down/);
  assert.deepEqual(shown, ["notepad.exe"]);
});

test("spoken runs, outside agents' runs, runs with no gate slot, other systems and the off switch are not touched", () => {
  const cases = [
    [fakeRun(), { input: "voice" }, {}, mac], [fakeRun({ external: true }), {}, {}, mac], [{ rt: {} }, {}, {}, mac],
    [fakeRun(), {}, {}, { os: "linux", env: {} }], [fakeRun(), {}, { typedShow: false }, mac], [fakeRun(), { input: "voice" }, {}, win],
  ];
  for (const [run, context, settings, opts] of cases) {
    const before = run.gate, start = run.start;
    typedStart(run, context, settings, { show: async () => assert.fail("shown") }, opts);
    assert.equal(run.gate, before);
    assert.equal(run.start, start);
    assert.equal(run.typedShow, undefined);
  }
});

test("high-risk apps (password managers, terminals) are never shown", async () => {
  const shown = [];
  const s = new TypedShow({ show: async (app) => { shown.push(app); return "unhid"; }, highRisk: async (app) => (/1password|terminal/i.test(app) ? { id: app } : null) });
  await s.note("observe", { app: "1Password" });
  await s.note("type_text", { app: "Terminal", text: "ls" });
  await s.note("click", { app: "Notes" });
  assert.deepEqual(shown, ["Notes"]);
});

test("a failing show never stops the step and is logged", async () => {
  const logs = [];
  const s = new TypedShow({ show: async () => { throw new Error("no"); }, highRisk: noRisk, log: (l) => logs.push(l) });
  assert.equal(await s.note("quicktime", { action: "seek" }), null);
  assert.match(logs[0], /could not show QuickTime Player/);
});

test("an app already visible or not running logs nothing", async () => {
  const logs = [];
  const answers = ["visible", "absent"];
  const s = new TypedShow({ show: async () => answers.shift(), highRisk: noRisk, log: (l) => logs.push(l) });
  await s.note("click", { app: "Notes" });
  await s.note("click", { app: "Mail" });
  assert.deepEqual(logs, []);
});

test("Windows: a stopped run never probes or restores an app, including a stopped result without a flag", async () => {
  for (const end of [{ stopped: true }, { result: { state: "stopped" } }]) {
    const seen = [];
    const run = fakeRun({ start: async () => Object.assign(run, end) });
    typedStart(run, {}, {}, { highRisk: (app) => { seen.push(app); }, show: (app) => { seen.push(app); } }, win);
    await run.gate("click", { app: "browser.exe" });
    await run.start();
    assert.deepEqual(seen, []);
  }
});

test("Windows: Stop during an asynchronous safety or PID check cancels the rest of cleanup", async () => {
  for (const stopAt of ["risk", "pid", "window"]) {
    const seen = [];
    const step = (op, app) => {
      seen.push([op, app]);
      if (op === stopAt) run.typedShow.cancel();
    };
    const run = fakeRun({ rt: { executor: { async op(op, args) {
      step(op, args.app);
      if (op === "window") assert.equal(args.if_running_pid, 57);
      return { pid: 57 };
    } } } });
    typedStart(run, {}, {}, { highRisk: async (app) => step("risk", app) }, win);
    await run.gate("click", { app: "browser.exe" });
    await run.gate("observe", { app: "editor.exe" });
    assert.equal(await run.start(), "done");
    const steps = ["risk", "pid", "window"];
    assert.deepEqual(seen, steps.slice(0, steps.indexOf(stopAt) + 1).map((op) => [op, "browser.exe"]));
  }
});
