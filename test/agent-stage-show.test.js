// Typed-task trial (src/agent/stage-show.js): off by default; on, a typed run unhides each app it works in once and
// never activates anything; spoken runs and outside agents' runs are left to stage.js and tasks.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Show, typedShowOn, typedStart } from "../src/agent/stage-show.js";

const on = { os: "darwin", env: {} }, settings = { typedShow: true };
const fakeRun = (extra = {}) => ({ gate: null, rt: { log: () => {} }, ...extra });

test("the switch is off unless config or env turns it on", () => {
  assert.equal(typedShowOn({}, {}), false);
  assert.equal(typedShowOn({ typedShow: true }, {}), true);
  assert.equal(typedShowOn({}, { OPENSKYDIVE_TYPED_SHOW: "1" }), true);
  assert.equal(typedShowOn({ typedShow: true }, { OPENSKYDIVE_TYPED_SHOW: "0" }), false);
});

test("a typed run unhides each app once, before its first step, and passes the gate on", async () => {
  const asked = [];
  const run = fakeRun({ gate: async (name) => (name === "click" ? "denied" : null) });
  typedStart(run, {}, settings, { unhide: async (app) => { asked.push(app); return "unhid"; } }, on);
  assert.equal(await run.gate("keynote", { action: "update_chart" }), null);
  await run.gate("keynote", { action: "update_chart", legend: false });
  assert.equal(await run.gate("click", { app: "Finder" }), "denied", "the run's own gate still decides");
  await run.gate("files", { action: "rename", path: "/tmp/x" });
  assert.deepEqual(asked, ["Keynote", "Finder"]);
});

test("spoken runs, outside agents' runs, runs with no gate slot and Windows are not touched", () => {
  for (const [run, context, opts] of [[fakeRun(), { input: "voice" }, on], [fakeRun({ external: true }), {}, on], [{ rt: {} }, {}, on], [fakeRun(), {}, { os: "win32", env: {} }]]) {
    const before = run.gate;
    typedStart(run, context, settings, { unhide: async () => assert.fail("unhid") }, opts);
    assert.equal(run.gate, before);
    assert.equal(run.show, undefined);
  }
});

test("off by default: a typed run keeps its gate", () => {
  const run = fakeRun();
  typedStart(run, {}, {}, {}, on);
  assert.equal(run.gate, null);
});

test("a failing unhide never stops the step", async () => {
  const logs = [];
  const s = new Show({ unhide: async () => { throw new Error("no"); }, log: (l) => logs.push(l) });
  assert.equal(await s.before("quicktime", { action: "seek" }), null);
  assert.match(logs[0], /could not unhide QuickTime Player/);
});
