// Founder 2026-12-21 ("未完成任务，能不能退积分" → "可以退积分"): an unfinished task gets back what its hosted calls cost,
// and the number shown comes only from the server's refund answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { ChatBrain } from "../src/agent/chat.js";
import { AgentRun } from "../src/agent/loop.js";
import { runBilling } from "../src/agent/receipts.js";
import { AccountApiError } from "../src/account/api.js";
import { CLOUD_PROVIDER } from "../src/account/index.js";

// An account whose server answers /me?calls= from `receipts` and POST /refund with `refund(body)`.
function account(receipts, refund, posted = []) {
  return {
    token: "t",
    api: {
      async call(method, path, { body } = {}) {
        if (method === "POST") { posted.push({ path, body }); return refund(body); }
        const ids = new URL(path, "http://x").searchParams.get("calls").split(",");
        return { account: {}, calls: ids.filter((id) => receipts[id]).map((id) => ({ id, ...receipts[id] })) };
      },
    },
  };
}

const RECEIPTS = { "osd-a": { outcome: "ok", credits: 4.5 }, "osd-b": { outcome: "ok", credits: 4.57 }, "osd-c": { outcome: "failed", credits: 0 } };
const runOf = (acct) => ({ id: "4f1c2d3e-0000-4000-8000-000000000001", brain: { calls: ["osd-a", "osd-b", "osd-c"], troubles: 0 }, rt: { account: acct, log() {} } });

test("an unfinished run asks the server to refund this task's calls and shows the server's number", async () => {
  const posted = [];
  const billing = await runBilling(runOf(account(RECEIPTS, () => ({ refunded: 9.07, calls: 2 }), posted)), false);
  assert.deepEqual(billing, { calls: 3, failed: 1, failed_credits: 0, waived: 0, charged: 0, refunded: 9.07 });
  assert.deepEqual(posted, [{ path: "/api/openskydive/refund", body: { task: "4f1c2d3e-0000-4000-8000-000000000001", calls: ["osd-a", "osd-b", "osd-c"] } }]);
});

test("a finished run, or a stop the user asked for, is not refunded", async () => {
  const posted = [];
  const billing = await runBilling({ ...runOf(account(RECEIPTS, () => ({ refunded: 9.07 }), posted)), brain: { calls: ["osd-a", "osd-b", "osd-c"], troubles: 1 } }, true);
  assert.equal(billing.refunded, undefined);
  assert.equal(billing.charged, 9.07);
  assert.equal(posted.length, 0);
});

test("a refused refund keeps the run billed and says why", async () => {
  const cap = await runBilling(runOf(account(RECEIPTS, () => { throw new AccountApiError(429, "refund_cap", "Today's refund limit is reached"); })), false);
  assert.deepEqual(cap, { calls: 3, failed: 1, failed_credits: 0, waived: 0, charged: 9.07, refund: "cap" });
  const down = await runBilling(runOf(account(RECEIPTS, () => { throw new AccountApiError(0, "unreachable", "down"); })), false);
  assert.equal(down.refund, "unavailable");
  assert.equal(down.charged, 9.07);
});

test("a run that cost nothing asks for no refund", async () => {
  const posted = [];
  const run = { ...runOf(account({ "osd-c": { outcome: "failed", credits: 0 } }, () => ({ refunded: 0 }), posted)), brain: { calls: ["osd-c"], troubles: 1 } };
  const billing = await runBilling(run, false);
  assert.equal(posted.length, 0);
  assert.equal(billing.charged, 0);
});

test("a run names its task on the brain, and a hosted call carries it beside its receipt id", async () => {
  const seen = [];
  const server = createServer((req, res) => { const q = new URL(req.url, "http://x").searchParams; seen.push([q.get("osd_call"), q.get("osd_task")]); res.writeHead(500).end("{}"); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const brain = new ChatBrain({ name: CLOUD_PROVIDER, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: "m" });
    const run = new AgentRun({ id: "4f1c2d3e-0000-4000-8000-000000000002", instruction: "x", brain, rt: { log() {} }, emit() {} });
    assert.equal(brain.task, run.id);
    await assert.rejects(brain.turn({ messages: [], tools: [] }));
    assert.match(seen[0][0], /^osd-/);
    assert.equal(seen[0][1], run.id);
  } finally { server.close(); }
});

test("a run paused at its step budget is not refunded: continue goes on from it", async () => {
  const posted = [];
  const billing = await runBilling(runOf(account(RECEIPTS, () => ({ refunded: 9.07 }), posted)), false, { refund: false });
  assert.equal(posted.length, 0);
  assert.equal(billing.charged, 9.07);
});

test("an answer that says the task could not be done ends the run unfinished", async () => {
  const { notDoneClaim } = await import("../src/agent/verify.js");
  assert.equal(notDoneClaim("NOT DONE: the result cannot show 43.", ["Make it show 43"]), "Not done: the result cannot show 43.");
  assert.equal(notDoneClaim("无法完成：7 乘以 6 的结果是 42。", ["让计算器显示 43"]), "未完成：7 乘以 6 的结果是 42。");
  assert.equal(notDoneClaim("**未完成**：没有找到文件", ["删除重复照片"]), "未完成：没有找到文件");
  assert.equal(notDoneClaim("12 + 44 = 56", ["add"]), null);
  assert.equal(notDoneClaim("I could not find a NOT DONE marker", ["x"]), null);
});

test("an unfinished run is refunded even when a receipt never comes", async () => {
  const posted = [];
  // osd-a and osd-b have receipts; osd-x never reached the server.
  const run = { ...runOf(account({ "osd-a": RECEIPTS["osd-a"], "osd-b": RECEIPTS["osd-b"] }, () => ({ refunded: 9.07, calls: 2 }), posted)), brain: { calls: ["osd-x", "osd-a", "osd-b"], troubles: 1 } };
  const billing = await runBilling(run, false, { wait: async () => {} });
  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0].body.calls, ["osd-x", "osd-a", "osd-b"]);
  assert.equal(billing.refunded, 9.07);
  assert.equal(billing.charged, 0);
  // A finished run with a missing receipt still says nothing rather than guess.
  assert.equal(await runBilling({ ...run, rt: { account: account({ "osd-a": RECEIPTS["osd-a"] }, () => ({})), log() {} } }, true, { wait: async () => {} }), null);
});

test("signed-out unfinished run on free credits never requests a refund and marks refund: sign_in", async () => {
  const called = [];
  const freeAccount = {
    token: null,
    free: { token: "osa_test_install" },
    api: { async call(method, path) { called.push([method, path]); throw new Error("must not call server"); } },
  };
  const base = { id: "4f1c2d3e-0000-4000-8000-000000000003", brain: { calls: ["osd-a"], troubles: 0 }, rt: { account: freeAccount, log() {} } };

  // Failed on free credits -> no server call, prompts sign-in.
  const failed = await runBilling(base, false);
  assert.deepEqual(failed, { calls: 0, failed: 0, failed_credits: 0, waived: 0, charged: 0, refund: "sign_in" });
  assert.equal(called.length, 0);

  // User stopped (ok=true) -> no prompt, no refund.
  assert.equal(await runBilling(base, true), null);
  const retriedStop = await runBilling({ ...base, brain: { calls: ["osd-a"], troubles: 1 } }, true);
  assert.equal(retriedStop.refund, undefined);

  // Paused at budget (refund=false) -> no prompt, no refund.
  const paused = await runBilling(base, false, { refund: false });
  assert.equal(paused.refund, undefined);

  // Own model (no hosted calls) -> no prompt, no refund.
  const ownModel = await runBilling({ ...base, brain: { calls: [], troubles: 0 } }, false);
  assert.equal(ownModel.refund, undefined);

  // Already free_used or browser_off -> no duplicate sign_in refund hint.
  assert.equal((await runBilling({ ...base, code: "free_used" }, false)).refund, undefined);
  assert.equal((await runBilling({ ...base, browserOff: { id: "chrome" } }, false)).refund, undefined);
  assert.equal(called.length, 0);
});
