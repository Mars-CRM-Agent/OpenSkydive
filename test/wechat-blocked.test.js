import { test } from "node:test";
import assert from "node:assert/strict";
import { agentTools, toPlan } from "../src/agent/tools.js";
import { frontPlan } from "../src/frontplan.js";
import { observeApp } from "../src/screentext.js";
import { isMainTitle } from "../src/wintitles.js";

const AX = "App=com.tencent.xinWeChat\n0 standard window Weixin\n\t1 close button";
const win = (title, capturable) => ({ id: title.length, title, onscreen: true, capturable });
const fake = (wins, sent = []) => ({
  ax: async () => AX, frame: async () => Buffer.from("f"), lastBlank: () => true,
  appWindows: async () => wins, windows: new Map(), reset: async () => {},
  frontSession: async () => ({ type: async (t) => sent.push(t), key: async (k) => sent.push(k), end: async () => {} }),
});

test("observe points at the chat's own window when WeChat blocks screenshots", async () => {
  const r = await observeApp(fake([win("Weixin", false), win("Alice", false)]), { app: "WeChat", screenshot: true });
  assert.match(r.text, /blocking screenshots/);
  assert.match(r.text, /double-click that chat/);
  assert.doesNotMatch(r.text, /has not drawn its content/);
});

test("the planner's type_text and press_key can aim at a chat window, on the Mac and on Windows", () => {
  assert.equal(toPlan("type_text", { app: "WeChat", text: "hi", window: "Alice" }).plan.window, "Alice");
  assert.equal(toPlan("press_key", { app: "WeChat", key: "Return", window: "Alice" }).plan.window, "Alice");
  assert.equal(toPlan("press_key", { app: "WeChat", key: "Return" }).plan.window, undefined);
  const props = (os, name) => agentTools(os).find((t) => t.function.name === name).function.parameters.properties;
  assert.ok(props("darwin", "type_text").window);
  assert.ok(props("win32", "type_text").window);
  assert.ok(props("win32", "press_key").window);
});

test("with screenshots blocked, nothing is typed into the main window", async () => {
  const sent = [];
  const { Engine } = await import("../src/engine.js");
  const engine = new Engine(fake([win("Weixin", false)], sent), null, {});
  for (const args of [{ app: "WeChat", steps: [{ type: "hi" }] }, { app: "WeChat", window: "Weixin", steps: [{ key: "Return" }] }]) {
    const res = await frontPlan(engine, { ...args, state: "none" });
    assert.equal(res.ok, false);
    assert.match(res.failed.error, /nothing was sent/);
  }
  assert.deepEqual(sent, []);
  assert.equal(isMainTitle("微信 (3)"), true);
  assert.equal(isMainTitle("File Transfer"), false);
});
