// Founder 2026-12-22: a hosted task stops at a per-task credit cap, says why and what to do next, and is never
// charged past the cap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";
import { TASK_CREDITS, capOf, overCap, pastCap, capText, creditCap, roomy, spentSoFar } from "../src/agent/credit-cap.js";

const app = "com.apple.calculator";

// An account whose server answers /me?calls= (at most 50 ids, as the server) from `receipts` and POST /refund.
function account(receipts, posted = [], reads = []) {
  return {
    token: "t",
    api: {
      async call(method, path, { body } = {}) {
        if (method === "POST") { posted.push({ path, body }); return { refunded: body.calls.reduce((n, id) => n + receipts[id].credits, 0), calls: body.calls.length }; }
        const ids = new URL(path, "http://x").searchParams.get("calls").split(",");
        assert.ok(ids.length <= 50, "the server reads at most 50 receipts");
        reads.push(ids.length);
        return { account: {}, calls: ids.filter((id) => receipts[id]).map((id) => ({ id, ...receipts[id] })) };
      },
    },
  };
}

// A hosted brain whose every turn makes one call costing `cost(n)` credits, and types a digit.
function hostedRun(cost, { creditCap, instruction = "work", posted = [], reads = [] } = {}) {
  const receipts = {};
  let n = 0;
  const brain = new ScriptBrain([() => { n++; const id = `osd-call-${n}`; brain.calls.push(id); receipts[id] = { outcome: "ok", credits: cost(n) }; return { calls: [tc(`c${n}`, "type_text", { app, text: String(n % 10) })] }; }]);
  brain.calls = [];
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {}, account: account(receipts, posted, reads) };
  const events = [];
  const run = new AgentRun({ id: "4f1c2d3e-0000-4000-8000-000000000002", instruction, brain, rt, emit: (e) => events.push(e), maxTurns: 200, verify: false, creditCap });
  return { run, events, turns: () => n, receipts };
}

test("the default cap is 100 credits; config 0 turns it off", () => {
  assert.equal(TASK_CREDITS, 100);
  assert.equal(capOf({}), 100);
  assert.equal(capOf({ creditCap: 40 }), 40);
  assert.equal(capOf({ creditCap: 0 }), 0);
});

test("overCap stops at the cap, and before a call like the last one would pass it", () => {
  assert.equal(overCap(100, { spent: 50, last: 10 }), false);
  assert.equal(overCap(100, { spent: 95, last: 10 }), true);
  assert.equal(overCap(100, { spent: 100, last: 0 }), true);
  assert.equal(overCap(0, { spent: 1e6, last: 1 }), false);
});

test("pastCap names every call from the one that first passes the cap", () => {
  const calls = [{ id: "a", credits: 60 }, { id: "b", credits: 30 }, { id: "c", credits: 20 }, { id: "d", credits: 5 }];
  assert.deepEqual(pastCap(100, calls).map((c) => c.id), ["c", "d"]);
  assert.deepEqual(pastCap(200, calls), []);
});

test("the pause text follows the user's language and never shows more than the cap", () => {
  assert.match(capText({ instruction: "帮我在网页上订机票" }, 100, 104.4), /已用掉 100 积分，达到单次任务上限 100 积分.*不会扣除.*继续.*最多 100 积分；/);
  assert.match(capText({ instruction: "幫我訂機票" }, 100, 80), /已用掉 80 點數，達到單次任務上限 100 點數.*最多 100 點數；/);
  assert.match(capText({ instruction: "book a flight" }, 100, 99), /used 99 credits, its limit of 100 credits per task\. Nothing past the limit is charged\. Reply "continue"/);
});

test("receipts are read 50 at a time and each only once", async () => {
  const receipts = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`osd-${i}`, { outcome: i % 10 ? "ok" : "failed", credits: i % 10 ? 1 : 0 }]));
  const reads = [];
  const run = { id: "r", creditCap: 100, brain: { calls: Object.keys(receipts) }, rt: { account: account(receipts, [], reads), log() {} } };
  const used = await spentSoFar(run);
  assert.deepEqual(reads, [50, 50, 20]);
  assert.equal(used.spent, 108);
  await spentSoFar(run);
  assert.deepEqual(reads, [50, 50, 20], "nothing read twice");
});

test("a hosted run pauses at the cap with code credit_cap and asks for no whole-task refund", async () => {
  const posted = [];
  const { run, events, turns } = hostedRun(() => 12, { posted });
  const r = await run.start();
  assert.equal(r.ok, false);
  assert.equal(r.code, "credit_cap");
  assert.equal(turns(), 8, "8 x 12 = 96 credits; a ninth call would pass 100");
  assert.match(r.text, /used 96 credits, its limit of 100/);
  assert.equal(posted.length, 0, "under the cap: nothing refunded, and a pause is not an unfinished task");
  assert.equal(events.find((e) => e.type === "final").code, "credit_cap");
});

test("a call that still passes the cap is refunded by name, so the task costs at most the cap", async () => {
  const posted = [];
  // Calls grow: 10, 20, 30, 40 = 100 after four; the check after three (60, last 30) lets a fourth run.
  const { run, turns } = hostedRun((n) => n * 10 + (n === 4 ? 5 : 0), { posted });
  const r = await run.start();
  assert.equal(turns(), 4);
  assert.equal(r.code, "credit_cap");
  assert.deepEqual(posted, [{ path: "/api/openskydive/refund", body: { task: "4f1c2d3e-0000-4000-8000-000000000002", calls: ["osd-call-4"] } }]);
  assert.match(r.text, /used 100 credits/);
});

test("a cap from config applies, and 0 lets the run go on", async () => {
  const small = hostedRun(() => 5, { creditCap: 20 });
  assert.equal((await small.run.start()).code, "credit_cap");
  assert.equal(small.turns(), 4);
  const off = hostedRun(() => 50, { creditCap: 0 });
  off.run.maxTurns = 6;
  const r = await off.run.start();
  assert.notEqual(r.code, "credit_cap");
  assert.ok(off.turns() >= 6);
});

test("a local planner (no hosted call ids) is never capped", async () => {
  const brain = new ScriptBrain([{ calls: [tc("c1", "type_text", { app, text: "1" })] }, { text: "done" }]);
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {}, account: account({}) };
  const r = await new AgentRun({ id: "r", instruction: "work", brain, rt, emit() {}, verify: false }).start();
  assert.equal(r.ok, true);
});

test("Mars-Live: a generation is priced by modality at Live's rates", async () => {
  const { liveCredits } = await import("../src/agent/realtime.js");
  // 10,000 text + 2,000 image in, 100 audio out: (7500 + 2000 + 1200) / 1e6 US$ x 300 = 3.21 credits
  const u = { promptTokenCount: 12000, promptTokensDetails: [{ modality: "TEXT", tokenCount: 10000 }, { modality: "IMAGE", tokenCount: 2000 }], responseTokenCount: 100, responseTokensDetails: [{ modality: "AUDIO", tokenCount: 100 }] };
  assert.equal(liveCredits(u), 3.21);
  assert.equal(liveCredits({ promptTokenCount: 1000 }), 0.9, "tokens without details count as audio, as the server prices them");
  assert.equal(liveCredits({ promptTokenCount: 0, thoughtsTokenCount: 1000, toolUsePromptTokenCount: 1000 }), 1.575, "thinking and tool-use prompt at text rates");
});

test("Mars-Live: the run pauses before a generation that would pass the cap, in the user's language", async () => {
  let n = 0;
  const brain = new ScriptBrain([() => { n++; brain.liveSpend = { spent: n * 30, last: 30 }; return { calls: [tc(`c${n}`, "type_text", { app, text: String(n % 10) })] }; }]);
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {}, account: account({}) };
  const run = new AgentRun({ id: "4f1c2d3e-0000-4000-8000-000000000009", instruction: "用计算器一直算下去", brain, rt, emit() {}, maxTurns: 50, verify: false });
  const r = await run.start();
  assert.equal(r.code, "credit_cap");
  assert.equal(n, 3, "90 spent; a fourth generation like the last would pass 100");
  assert.match(r.text, /^这个任务已用掉约 90 积分，再做一步就会超过单次任务上限 100 积分，已先暂停。回复“继续”会接着做，再给它最多 100 积分；/);
});

test("far from the cap a turn does not wait for the receipts; near it, it does", async () => {
  assert.equal(roomy(100, undefined), true);
  assert.equal(roomy(20, undefined), false, "a small cap is always read first");
  assert.equal(roomy(100, { spent: 10, last: 5 }), true);
  assert.equal(roomy(100, { spent: 40, last: 5 }), false);
  let answer;
  const receipts = { a: { outcome: "ok", credits: 3 } }, acc = account(receipts), call = acc.api.call;
  acc.api.call = async (...a) => { await new Promise((r) => { answer = r; }); return call(...a); };
  const run = { id: "r", brain: { calls: ["a"] }, rt: { account: acc, log() {} } };
  assert.equal(await creditCap(run), null, "returned while the server has not answered");
  answer();
  await run.capReading;
  assert.equal(run.capUsed.spent, 3);
});
