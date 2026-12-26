// Window binding, review of #243: a binding must not lock a run in its old window.
// 1. A window of the same kind that the run's own action opened (Ctrl+N, "open in new window") is
//    followed, and the read says so; a window that was there before the action (a decoy) is not.
// 2. Bindings belong to one run (the scope Runtime.run sets): another run, or the next task after
//    the user moved to another window, starts unbound, and two runs never clear each other's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeExecutor } from "../src/executor/native.js";
import { bindScope } from "../src/executor/native/bind.js";
import { Runtime } from "../src/tools.js";
import { fakeHelper, socketPath } from "./native-fake.js";

const make = (path) => new NativeExecutor({ socket: path, timeoutMs: 2000, launchWaitMs: 2000 }, () => {}, { verify: null, cdp: null });
const w = (window, pid = 40) => ({ window, pid });

// A fake explorer.exe: `wins` is the same-kind app windows front first; a read goes to its bind, or
// to the front window when unbound.
function explorer(state) {
  const read = (r) => {
    const b = r.bind ?? state.wins[0];
    return { text: `Window: "${state.titles[b.window]}", App: explorer.exe\n  0 window`, bound: b, windows: state.wins };
  };
  return { ax: read, window: (r) => ({ ...read(r), x: 0, y: 0, width: 10, height: 10, windowId: (r.bind ?? state.wins[0]).window }), key: () => ({}) };
}

test("a window of the same kind that the run's own action opened is followed, and the read says so", async () => {
  const path = socketPath();
  const state = { wins: [w(9000, 41), w(7001)], titles: { 7001: "Target", 7005: "Target (2)", 9000: "Decoy" } };
  const h = await fakeHelper(path, explorer(state));
  const x = make(path);
  try {
    await x.ax("explorer.exe");
    x.bindings.forget("explorer.exe");
    state.wins = [w(7001), w(9000, 41)];
    await x.ax("explorer.exe"); // bound to Target
    await x.key("explorer.exe", "ctrl+n");
    state.wins = [w(7005), w(7001), w(9000, 41)]; // the action opened a second Target window in front
    const text = await x.ax("explorer.exe");
    assert.deepEqual(h.seen.at(-1).bind, w(7005));
    assert.match(text.split("\n")[0], /^Window: "Target \(2\)", App: explorer\.exe.*new window/);
    await x.key("explorer.exe", "f2");
    assert.deepEqual(h.seen.at(-1).bind, w(7005), "input goes to the new window too");
    const again = await x.ax("explorer.exe");
    assert.doesNotMatch(again, /new window/, "said once");
  } finally { await x.close(); await h.close(); }
});

test("a window that was there before the action never takes the binding", async () => {
  const path = socketPath();
  const state = { wins: [w(7001)], titles: { 7001: "Target", 9000: "Decoy" } };
  const h = await fakeHelper(path, explorer(state));
  const x = make(path);
  try {
    await x.ax("explorer.exe");
    state.wins = [w(9000, 41), w(7001)]; // the user brings another folder window to the front
    await x.ax("explorer.exe");
    assert.deepEqual(h.seen.at(-1).bind, w(7001));
    await x.key("explorer.exe", "ctrl+a");
    const text = await x.ax("explorer.exe");
    assert.deepEqual(h.seen.at(-1).bind, w(7001));
    assert.match(text, /^Window: "Target"/);
    await x.key("explorer.exe", "ctrl+x");
    assert.deepEqual(h.seen.at(-1).bind, w(7001));
  } finally { await x.close(); await h.close(); }
});

test("bindings belong to one run: another run starts unbound and never clears them", async () => {
  const path = socketPath();
  const state = { wins: [w(7001)], titles: { 7001: "A", 7002: "B" } };
  const h = await fakeHelper(path, explorer(state));
  const x = make(path);
  try {
    await bindScope.run("run-1", () => x.ax("explorer.exe"));
    state.wins = [w(7002), w(7001)]; // the user moves to window B and starts another task
    await bindScope.run("run-2", async () => {
      await x.ax("explorer.exe");
      assert.equal(h.seen.at(-1).bind, undefined, "the new run reads unbound");
      await x.key("explorer.exe", "ctrl+a");
      assert.deepEqual(h.seen.at(-1).bind, w(7002));
      x.unbind("explorer.exe");
    });
    await bindScope.run("run-1", () => x.key("explorer.exe", "f2"));
    assert.deepEqual(h.seen.at(-1).bind, w(7001), "run-2's unbind left run-1's binding alone");
  } finally { await x.close(); await h.close(); }
});

test("a binding left unused for a long time is dropped", async () => {
  const path = socketPath();
  const state = { wins: [w(7001)], titles: { 7001: "A" } };
  const h = await fakeHelper(path, explorer(state));
  const x = make(path);
  let now = 1_000_000;
  x.bindings.now = () => now;
  try {
    await x.ax("explorer.exe");
    now += 11 * 60_000;
    await x.key("explorer.exe", "ctrl+a");
    assert.equal(h.seen.at(-1).bind, undefined);
  } finally { await x.close(); await h.close(); }
});

test("Runtime.run gives each request its run's binding scope", async () => {
  const seen = [];
  const rt = new Runtime({ pollMs: 5 }, { executor: { reset: async () => {} }, vision: {}, log() {} });
  await rt.run(async () => seen.push(bindScope.getStore()), { owner: "mcp:tab-1" });
  await rt.run(async () => seen.push(bindScope.getStore()), { owner: "openskydive:agent", scope: "agent:run-7" });
  assert.deepEqual(seen, ["mcp:tab-1", "agent:run-7"]);
});
