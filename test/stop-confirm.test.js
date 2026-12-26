// PR #228: a menu Stop on a test Mac took the run off the bar while the service went on with it (run 1f077bc5). The
// Stop landed while the run read its credit receipts between turns (credit-cap.js), aborted the last turn's spent
// controller, and the next turn started on a fresh one: the run acted after the Stop and then ended as an error. Stop
// now ends the run at the next turn, POST /agent/stop answers only once the run has ended, and the apps send Stop
// again until it has, so a stop that did not take is never shown as one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { stopAndWait } from "../src/agent/stopwait.js";

const app = "com.apple.calculator";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("a Stop that lands while the run reads its credit receipts ends it before another turn", async () => {
  let turns = 0, run;
  const brain = new ScriptBrain([() => { turns++; brain.calls.push(`osd-call-${turns}`); return { calls: [tc(`c${turns}`, "type_text", { app, text: String(turns) })] }; }]);
  brain.calls = [];
  // The receipts read between turn 1 and turn 2 is where the Stop arrives, as on the test Mac.
  const api = { async call() { if (turns === 1) run.stop(); await new Promise((r) => setTimeout(r, 20)); return { account: {}, calls: [{ id: "osd-call-1", outcome: "ok", credits: 1 }] }; } };
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {}, account: { token: "t", api } };
  run = new AgentRun({ id: "4f1c2d3e-0000-4000-8000-000000000003", instruction: "work", brain, rt, emit() {}, maxTurns: 20, verify: false, creditCap: 100 });
  const r = await run.start();
  assert.equal(r.state, "stopped");
  assert.equal(turns, 1, "no model turn after the Stop");
  assert.equal(r.tool_calls, 1, "no action after the Stop");
});

test("POST /agent/stop answers stopped only once the run has ended", async () => {
  const logs = [];
  const run = { id: "r1", result: null, stop() { setTimeout(() => { this.result = { state: "stopped" }; }, 60); } };
  const runs = { rt: { log: (l) => logs.push(l) }, stop: (id) => { const x = id === "r1" || id == null ? run : null; x?.stop(); return x; } };
  assert.deepEqual(await stopAndWait(runs, "r1"), { run_id: "r1", stopped: true, state: "stopped" });
  assert.match(logs.at(-1), /r1 stop: ended stopped/);
  assert.equal(await stopAndWait(runs, "gone"), null);
});

test("a run that does not end in time is answered as still running, so the app sends Stop again", async () => {
  const run = { id: "r2", result: null, stops: 0, stop() { this.stops++; } };
  const runs = { stop: () => { run.stop(); return run; } };
  assert.deepEqual(await stopAndWait(runs, "r2", { waitMs: 60 }), { run_id: "r2", stopped: false, state: "running" });
});

test("both apps send Stop until the service confirms, and never keep a stop that did not take", () => {
  const mac = read("app/Sources/OpenSkydive/HUDModel+StopConfirm.swift");
  assert.match(mac, /for attempt in 0\.\.<StopConfirm\.attempts/);
  assert.match(mac, /restoreUnstopped/);
  assert.match(read("app/Sources/OpenSkydive/HUDModel.swift"), /confirmStop\(id/);
  assert.match(read("app/Sources/OpenSkydive/AgentClient.swift"), /func stop\(_ runID: String\?\) async -> StopReply/);
  const win = read("app-win/src/OpenSkydive.Win/CommandBar/HudModel.StopConfirm.cs");
  assert.match(win, /for \(var attempt = 0; attempt < Attempts; attempt\+\+\)/);
  assert.match(win, /RestoreUnstopped/);
  assert.match(read("app-win/src/OpenSkydive.Win/CommandBar/HudModel.cs"), /ConfirmStop\(id/);
  assert.doesNotMatch(read("app-win/src/OpenSkydive.Win/CommandBar/AgentClient.cs"), /await PostAsync\("agent\/stop"[^\n]*\n\s*\}\s*\n\s*catch \{ \}/);
});
