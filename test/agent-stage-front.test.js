// What counts as the user switching away (src/agent/stage.js): an unknown front proves nothing, and a Windows Store
// app's window (owned by ApplicationFrameHost, not by Calculator or Settings) is still the window the run raised.
// The Windows watcher (src/executor/front-win.js) passes its script with -EncodedCommand, which PowerShell runs whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Stage } from "../src/agent/stage.js";
import { ForegroundWatch, encoded } from "../src/executor/front-win.js";

function desk(front) {
  const d = { now: front, raised: [], logs: [] };
  d.deps = { front: async () => d.now, raise: async (app) => { d.raised.push(app); d.now = d.onRaise?.(app) ?? d.now; }, highRisk: async () => null, log: (s) => d.logs.push(s), settle: async () => {} };
  return d;
}

test("an unknown front (the watcher has not answered) is not the user switching away", async () => {
  const d = desk(null);
  const s = new Stage(d.deps);
  await s.before("press_key", { app: "Calculator" });
  await s.before("click", { app: "Calculator" });
  await s.before("click", { app: "Calculator" });
  assert.equal(s.yielded, false);
  assert.deepEqual(d.raised, ["Calculator", "Calculator", "Calculator"], "each step brings it up, since nothing says it is in front");
  assert.equal(d.logs.some((l) => /switched/.test(l)), false);
});

test("a Store app's window, named ApplicationFrameHost, stays the run's own; another one is the user's", async () => {
  const d = desk({ name: "WindowsTerminal", hwnd: 1, pid: 10 });
  d.onRaise = () => ({ name: "ApplicationFrameHost", hwnd: 7, pid: 20 });
  const s = new Stage(d.deps);
  await s.before("press_key", { app: "Calculator" });
  await s.before("click", { app: "Calculator" });
  await s.before("click", { app: "Calculator" });
  assert.deepEqual(d.raised, ["Calculator"], "raised once, then seen in front");
  assert.equal(s.yielded, false);
  d.now = { name: "ApplicationFrameHost", hwnd: 9, pid: 20 }; // the user opened Settings: same host process, another window
  await s.before("click", { app: "Calculator" });
  assert.equal(s.yielded, true);
  assert.deepEqual(d.raised, ["Calculator"], "never taken back");
});

test("the Windows watcher runs its script whole (-EncodedCommand) and reports the front window", async () => {
  let args = null;
  const { EventEmitter } = await import("node:events");
  const spawn = (cmd, a) => { args = a; const c = new EventEmitter(); c.stdout = new EventEmitter(); c.kill = () => {}; setTimeout(() => c.stdout.emit("data", "42|7|ApplicationFrameHost\n"), 5); return c; };
  const w = new ForegroundWatch({ spawn });
  assert.deepEqual(await w.front(), { hwnd: 42, pid: 7, name: "ApplicationFrameHost", exe: "ApplicationFrameHost.exe" });
  w.stop();
  const i = args.indexOf("-EncodedCommand");
  assert.ok(i > 0 && !args.includes("-Command"));
  const script = Buffer.from(args[i + 1], "base64").toString("utf16le");
  assert.match(script, /GetForegroundWindow/);
  assert.match(script, /while \(\$true\)/);
  assert.equal(encoded("a"), Buffer.from("a", "utf16le").toString("base64"));
});
