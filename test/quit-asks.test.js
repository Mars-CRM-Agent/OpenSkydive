// An app that is still running after a quit request (it asks first: exit or minimize to tray? save?).
// macOS answers with Escape and a second request; Windows keeps the app's question on screen; and a
// repeated quit of the same app soon after fails at once instead of waiting and re-raising it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/engine.js";
import { quitStep, QUIT_ASKED_MS } from "../src/quit.js";

function fakeX({ quitEscape = false, states = ["running"] } = {}) {
  const calls = [];
  return {
    calls, canQuit: true, quitEscape,
    async quit(app) { calls.push(["quit", app]); return { state: states.length > 1 ? states.shift() : states[0], name: app, waited_ms: 5000 }; },
    async key(app, k) { calls.push(["key", app, k]); return "ok"; },
    async ax() { return "0 standard window"; },
    async frame() { return Buffer.alloc(0); },
  };
}
const on = async () => {};

test("macOS: a quit still running gets one Escape and a second request", async () => {
  const x = fakeX({ quitEscape: true, states: ["running", "quit"] });
  const r = await new Engine(x, {}).plan({ app: "Notes", steps: [{ quit: true }], state: "none" });
  assert.equal(r.ok, true);
  assert.deepEqual(x.calls, [["quit", "Notes"], ["key", "Notes", "Escape"], ["quit", "Notes"]]);
});

test("Windows: a quit still running is asked once, with no Escape that would cancel the app's question", async () => {
  const x = fakeX();
  const r = await new Engine(x, {}).plan({ app: "Player", steps: [{ quit: true }], state: "none" });
  assert.equal(r.ok, false);
  assert.deepEqual(x.calls, [["quit", "Player"]]);
  assert.match(r.failed.error, /still running 5 s after it was asked to quit: .*minimize to tray.*Observe it and answer that dialog; do not call quit_app on it again/);
  assert.doesNotMatch(r.failed.error, /after Escape/);
});

test("a second quit of an app that just answered still running fails at once, until the window passes", async () => {
  let t = 1000;
  const now = () => t;
  const x = fakeX();
  await assert.rejects(quitStep(x, "Player", on, now), /still running/);
  t += 12_000;
  await assert.rejects(quitStep(x, "player", on, now), /was asked to quit 12 s ago and was still running, so it is not asked again: .*Observe it/);
  assert.equal(x.calls.length, 1, "the helper was not asked again");
  t += QUIT_ASKED_MS;
  await assert.rejects(quitStep(x, "Player", on, now), /still running 5 s/);
  assert.equal(x.calls.length, 2);
});

test("a quit that goes through clears the memory, and other apps are not held back", async () => {
  let t = 0;
  const now = () => t;
  const state = { Player: "running", Editor: "quit" };
  const x = { canQuit: true, async quit(app) { return { state: state[app], name: app }; } };
  await assert.rejects(quitStep(x, "Player", on, now), /still running/);
  assert.match(await quitStep(x, "Editor", on, now), /quit Editor: all its windows and tabs are closed/);
  state.Player = "quit";
  t = QUIT_ASKED_MS + 1;
  assert.match(await quitStep(x, "Player", on, now), /quit Player/);
  state.Player = "running";
  t += 1;
  await assert.rejects(quitStep(x, "Player", on, now), /still running 5 s after/, "a quit that went through left no memory");
});
