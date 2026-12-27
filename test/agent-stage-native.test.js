// A spoken task done by a macOS native tool (keynote, quicktime, shortcuts, ...) shows that tool's app, which the
// call itself never names (src/agent/stage.js NATIVE_APP); tools that act on no app show nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Stage, shownApp } from "../src/agent/stage.js";

function desk(front) {
  const d = { now: front, raised: [] };
  d.deps = { front: async () => d.now, raise: async (app) => { d.raised.push(app); d.now = { name: app }; }, highRisk: async () => null, log: () => {}, settle: async () => {} };
  return d;
}

test("native tools show the app they work in", async () => {
  assert.equal(shownApp("keynote", { action: "update_chart" }), "Keynote");
  assert.equal(shownApp("quicktime", { action: "seek" }), "QuickTime Player");
  assert.equal(shownApp("shortcuts", { action: "create", name: "Say Hello" }), "Shortcuts");
  assert.equal(shownApp("click", { app: " Finder " }), "Finder");
  assert.equal(shownApp("files", { action: "rename", path: "/tmp/x" }), "", "a tool bound to no app shows nothing");
  assert.equal(shownApp("mark_screen", { app: "Finder" }), "", "only tools that act on args.app show it");
});

test("a spoken Keynote task brings Keynote up once, then leaves it in front", async () => {
  const d = desk({ name: "Ghostty" });
  const s = new Stage(d.deps);
  await s.before("keynote", { action: "update_chart", chart_type: "bar" });
  await s.before("keynote", { action: "update_chart", legend: false });
  assert.deepEqual(d.raised, ["Keynote"]);
});

test("after the user switches away, a native tool raises nothing more", async () => {
  const d = desk({ name: "Ghostty" });
  const s = new Stage(d.deps);
  await s.before("quicktime", { action: "info" });
  d.now = { name: "Safari" };
  await s.before("quicktime", { action: "seek", time: 12 });
  assert.deepEqual(d.raised, ["QuickTime Player"]);
  assert.equal(s.yielded, true);
});
