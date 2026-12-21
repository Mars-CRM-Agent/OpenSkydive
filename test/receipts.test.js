// Issue #43, founder 2026-12-21: what a failed or recovered call cost comes from the server's receipts, and status
// lines while a run recovers never say "failed".
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain } from "./fake-brain.js";
import { RunManager } from "../src/agent/runs.js";
import { ChatBrain } from "../src/agent/chat.js";
import { CloudFallback } from "../src/agent/fallback.js";
import { runBilling, retryStatus } from "../src/agent/receipts.js";
import { CLOUD_PROVIDER } from "../src/account/index.js";
import { Engine } from "../src/engine.js";

const OWN = { name: "gemini", baseUrl: "https://example.invalid/v1", model: "gemini-3-flash", convention: "norm1000" };
const CLOUD = { name: CLOUD_PROVIDER, baseUrl: "http://127.0.0.1:9/v1", model: "Mars-2.0 Flare", convention: "norm1000" };

// An account whose server answers /me?calls= from `receipts` (id -> {outcome, credits}).
function account(receipts, asked = []) {
  return {
    token: "t", hostedProvider: () => null,
    api: { async call(method, path) { asked.push(path); const ids = new URL(path, "http://x").searchParams.get("calls").split(","); return { account: {}, calls: ids.filter((id) => receipts[id]).map((id) => ({ id, ...receipts[id] })) }; } },
  };
}

test("status lines while a run recovers say retrying or switching, never failed", () => {
  assert.deepEqual(retryStatus({ status: 429, wait_ms: 2400, attempt: 1 }), ["retrying", "2 s"]);
  assert.deepEqual(retryStatus({ status: 502, from: "relay-a", switched_to: "relay-b", wait_ms: 0 }), ["switching", "relay-b"]);
});

test("a hosted call carries a receipt id; a plain provider's call does not", async () => {
  const seen = [];
  const fallbackMarks = [];
  const server = createServer((req, res) => { const q = new URL(req.url, "http://x").searchParams; seen.push(q.get("osd_call")); fallbackMarks.push(q.get("osd_fallback")); res.writeHead(500).end("{}"); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    const hosted = new ChatBrain({ name: CLOUD_PROVIDER, baseUrl: base, model: "m" });
    await assert.rejects(hosted.turn({ messages: [], tools: [] }));
    assert.equal(seen.length, 1);
    assert.match(seen[0], /^osd-[0-9a-f-]{36}$/);
    assert.deepEqual(hosted.calls, [seen[0]]);
    assert.equal(hosted.troubles > 0, true);
    const fb = new ChatBrain({ name: CLOUD_PROVIDER, baseUrl: base, model: "m" });
    fb.fallbackCalls = true;
    await assert.rejects(fb.turn({ messages: [], tools: [] }));
    assert.equal(fallbackMarks.at(-1), "1", "a fallback brain's call is marked, so the server does not bill it");
    assert.equal(fallbackMarks[0], null, "a plain hosted call is not");
    seen.length = 1;
    const own = new ChatBrain({ name: "gemini", baseUrl: base, model: "m" });
    await assert.rejects(own.turn({ messages: [], tools: [] }));
    assert.equal(seen[1], null);
    assert.deepEqual(own.calls, []);
  } finally { server.close(); }
});

test("billing comes only from receipts; a run without trouble asks nothing", async () => {
  const asked = [];
  const brain = { calls: ["osd-a", "osd-b", "osd-c"], troubles: 1 };
  const run = { id: "r", brain, rt: { account: account({ "osd-a": { outcome: "failed", credits: 0 }, "osd-b": { outcome: "aborted", credits: 0 }, "osd-c": { outcome: "ok", credits: 1.25 } }, asked) } };
  assert.deepEqual(await runBilling(run, true), { calls: 3, failed: 2, failed_credits: 0, waived: 0, charged: 1.25 });
  assert.equal(asked.length, 1);
  const calm = { id: "q", brain: { calls: ["osd-d"], troubles: 0 }, rt: run.rt };
  assert.equal(await runBilling(calm, true), null);
  assert.equal(asked.length, 1, "no trouble, no read");
  const signedOut = { id: "s", brain, rt: { account: { token: null } } };
  assert.deepEqual(await runBilling(signedOut, false), { calls: 0, failed: 0, failed_credits: 0, waived: 0, charged: 0 }, "signed out: nothing can be charged");
});

test("an own-key planner that fails over: the final event carries the cloud model's receipts, waived ones apart", async () => {
  const cloud = new ScriptBrain([{ text: "Done on the cloud." }]);
  cloud.calls = ["osd-cloud-1", "osd-cloud-2"];
  const own = { calls: [], troubles: 1, async turn() { throw Object.assign(new Error("gemini: HTTP 500 upstream went away"), { status: 500 }); } };
  const dir = mkdtempSync(join(tmpdir(), "osd-rc-"));
  const rt = {
    cfg: { provider: { ...OWN }, providers: [{ ...OWN }, { ...CLOUD }], agent: {}, logDir: dir }, account: account({ "osd-cloud-1": { outcome: "waived", credits: 0 }, "osd-cloud-2": { outcome: "ok", credits: 0.8 } }),
    run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {},
  };
  const runs = new RunManager(rt, { planner: () => own, fallback: (p) => new CloudFallback({ provider: p, providers: rt.cfg.providers, account: rt.account, build: () => cloud }) });
  const events = [];
  runs.subscribe((e) => events.push(e));
  const r = await runs.start("open calculator").done;
  assert.equal(r.ok, true);
  const fin = events.find((e) => e.type === "final");
  assert.deepEqual(fin.billing, { calls: 2, failed: 0, failed_credits: 0, waived: 1, charged: 0.8 }, "past the server's cap a fallback call is billed");
  assert.equal(fin.fallback.reason, "error");
  const statuses = events.filter((e) => e.type === "status").map((e) => `${e.state} ${e.message ?? ""}`);
  assert.ok(statuses.some((s) => s.startsWith("switching Mars-2.0 Flare")));
  assert.ok(!statuses.some((s) => /fail/i.test(s)), statuses.join(" | "));
});
