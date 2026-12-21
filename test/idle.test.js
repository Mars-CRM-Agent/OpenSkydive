// The check of an answer that changed nothing while the user asked for a change (src/agent/idle.js):
// "打开相册，删除重复的照片" answered "no duplicates" without opening Photos, or from accessibility text only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { LOOK_FIRST_TASK, asksChange } from "../src/agent/idle.js";

const rt = () => ({ run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} });
const runOf = (brain, instruction, extra = {}) => new AgentRun({ id: "r", instruction, brain, rt: rt(), emit() {}, ...extra });
const userTexts = (req) => req.messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);

test("only requests that ask for a change are checked", () => {
  assert.equal(asksChange(["打开相册，删除重复的照片"]), true);
  assert.equal(asksChange(["Delete the duplicate photos."]), true);
  assert.equal(asksChange(["What does the calculator show?"]), false);
  assert.equal(asksChange(["打开计算器"]), false);
});

test("a 'nothing to delete' answer without any look is sent to look first", async () => {
  const brain = new ScriptBrain([
    { text: "已为您检查相册，未发现明显的重复照片。" }, // no tool at all
    { calls: [tc("o", "observe", { app: "Photos", screenshot: true })] },
    { text: "相册里有两张相同的照片。" },
  ]);
  const res = await runOf(brain, "打开相册，删除重复的照片").start();
  assert.ok(userTexts(brain.requests[1]).includes(LOOK_FIRST_TASK));
  assert.equal(res.text, "相册里有两张相同的照片。");
});

test("an answer from accessibility text only is sent to look at a screenshot", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("o", "observe", { app: "Photos" })] },
    { text: "No duplicates found." },
    { calls: [tc("o2", "observe", { app: "Photos", screenshot: true })] },
    { text: "No duplicates found." },
  ]);
  await runOf(brain, "Delete the duplicate photos.").start();
  assert.ok(userTexts(brain.requests[2]).some((t) => /not seen "Photos" as a picture/.test(t)));
});

test("a read-only request keeps its one answer", async () => {
  const brain = new ScriptBrain([{ text: "It shows 42." }]);
  const res = await runOf(brain, "What does the calculator show?").start();
  assert.equal(brain.requests.length, 1);
  assert.equal(res.text, "It shows 42.");
});

test("with a judge, a 'nothing needed' answer after a screenshot gets a verdict, and NOT DONE sends it back", async () => {
  const brain = new ScriptBrain([
    { calls: [tc("o", "observe", { app: "Photos", screenshot: true })] },
    { text: "No duplicates found." },
    { text: "- duplicates: two identical pictures remain\nNOT DONE: two identical pictures are still in the library" }, // the verdict
    { text: "I could not delete them." },
    { text: "NOT DONE: two identical pictures are still in the library" },
  ]);
  const res = await runOf(brain, "Delete the duplicate photos.", { judge: true }).start();
  assert.ok(userTexts(brain.requests[3]).some((t) => /check of the screen says the task is not done/.test(t)));
  assert.equal(res.ok, false);
  assert.match(res.text, /^Not done: two identical pictures/);
});

test("the planner reads which menu item a key chose, and a key that had no effect", async () => {
  const { stepNote } = await import("../src/action-result.js");
  assert.equal(stepNote({ note: "pressed", effect: "confirmed", evidence: 'chose the menu item "删除1张照片" with the app briefly in front' }), 'pressed: chose the menu item "删除1张照片" with the app briefly in front');
  assert.match(stepNote({ note: "pressed", effect: "suspected_noop", evidence: 'its menu item "删除照片" stayed disabled', hint: "select it first" }), /^pressed, but it had no effect: its menu item "删除照片" stayed disabled \(select it first\)$/);
  assert.equal(stepNote({ note: "clicked", effect: "unverifiable" }), "clicked");
});
