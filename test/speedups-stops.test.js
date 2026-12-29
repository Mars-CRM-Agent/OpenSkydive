// Speed switches never get past a stop or a confirmation: an early end (closing.js) runs only after every stop
// check of the turn, and merged steps (merge.js) never run a send, payment, delete or publish behind other steps.
// The runs use the shipped defaults (no switch passed). Fakes and a temp folder only: no app is driven.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeStepsOn, skipClosingOn } from "../src/agent/closing.js";
import { sensitive } from "../src/agent/merge.js";
import { runFiles } from "../src/agent/native-tools/files.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { FakeExecutor } from "./fake-llm.js";
import { Runtime } from "../src/tools.js";
import { AgentRun } from "../src/agent/loop.js";

const consent = await import("../src/consent/index.js").catch(() => ({}));
// File tools stay inside the home folder: this test process gets a temporary one.
const HOME = mkdtempSync(join(tmpdir(), "osd-stop-home-"));
Object.assign(process.env, { HOME, USERPROFILE: HOME });

// A run with the default switches whose tool calls go to `exec` (call → result) instead of an app.
async function runWith(replies, exec, instruction = "Rename the photos to trip-1 onward.") {
  const brain = new ScriptBrain(replies);
  const rt = new Runtime({ pollMs: 5 }, { executor: Object.assign(new FakeExecutor(), { async reset() {} }), vision: {}, log() {} });
  const run = new AgentRun({ id: "r", instruction, brain, rt, emit() {}, verify: false });
  Object.assign(run, { skipClosing: skipClosingOn({}, {}), mergeSteps: mergeStepsOn({}, {}) });
  const ran = [];
  run.exec = async (call) => { ran.push(call.function.name); return { call, ...(await exec(call)) }; };
  const r = await run.start();
  return { r, brain, ran };
}

// A real rename in a temp folder, so the readback of the early end would confirm it.
async function renamed() {
  const dir = mkdtempSync(join(HOME, "photos-"));
  for (const n of ["b.png", "a.jpg"]) writeFileSync(join(dir, n), "x");
  const out = await runFiles({ action: "rename_all", path: dir, pattern: "trip-{n}" }, {});
  const last = tc("f", "files", { action: "rename_all", path: dir, pattern: "trip-{n}", done_message: "Renamed." });
  return { last, out: { text: "ok: renamed 2 files", renamed: out.renamed } };
}

test("the shipped defaults turn both switches on", () => {
  assert.equal(skipClosingOn({}, {}), true);
  assert.equal(mergeStepsOn({}, {}), true);
});

test("control: a confirmed last step with done_message ends the run without another model call", async () => {
  const { last, out } = await renamed();
  const { r, brain } = await runWith([{ calls: [last] }, { text: "model answer" }], async () => out);
  assert.deepEqual([r.ok, r.text], [true, "Renamed."]);
  assert.equal(brain.requests.length, 1);
});

test("a high-risk stop in the same turn wins over the early end", async () => {
  const { last, out } = await renamed();
  const hit = { highRisk: { kind: "terminal", name: "Terminal" } };
  const { r } = await runWith([{ calls: [last] }, { text: "model answer" }], async () => ({ ...out, failed: hit }));
  assert.equal(r.ok, false);
  assert.notEqual(r.text, "Renamed.");
  assert.match(r.text, /Terminal/);
});

test("a payment the user has not approved stops the run before any early end", { skip: !consent.paymentStop && "needs the payment check (#180)" }, async () => {
  const { last, out } = await renamed();
  const payment = { app: "Shop", amount: "$12.00", answer: "declined" };
  const { r } = await runWith([{ calls: [last] }, { text: "model answer" }], async () => ({ ...out, failed: { payment } }));
  assert.equal(r.ok, false);
  assert.notEqual(r.text, "Renamed.");
});

test("send, pay, delete and publish count as steps that need a turn of their own, in English and Chinese", () => {
  for (const d of ["Send", "Pay now", "Buy", "Delete", "Move to Trash", "Publish", "Post", "Tweet", "Share", "Confirm", "发送", "付款", "删除", "发布", "发表", "分享", "确认"])
    assert.equal(sensitive("click", { app: "App", description: d }), true, d);
  for (const d of ["Bold", "Next page", "Search", "格式"]) assert.equal(sensitive("click", { app: "App", description: d }), false, d);
});

for (const [what, args] of [
  ["send", { app: "Mail", description: "Send" }],
  ["pay", { app: "Shop", description: "Pay now" }],
  ["delete", { app: "Finder", description: "Move to Trash" }],
  ["publish", { app: "Blog", description: "Publish" }],
]) {
  test(`merged steps: a ${what} behind another step is not run, and its done_message ends nothing`, async () => {
    const step = tc("t", "type_text", { app: args.app, text: "hello" });
    const risky = tc("c", "click", { ...args, done_message: "Done." });
    const { r, brain, ran } = await runWith([{ calls: [step, risky] }, { text: "I stopped before that step." }], async () => ({ text: "ok", app: args.app }), "Write hello.");
    assert.deepEqual(ran, ["type_text"], `the ${what} click never reached the app`);
    assert.equal(brain.requests.length, 2, "the model looks again instead of the run ending early");
    const back = JSON.stringify(brain.requests[1].messages);
    assert.match(back, /cancelled: this step/);
    assert.equal(r.text, "I stopped before that step.");
  });
}
