// The onboarding first-task events of the usage log: allowed fields only, the run's own outcome, and the log switch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { onboardingRecord, runRecord, ONBOARDING_EVENTS } from "../src/telemetry/record.js";
import { UsageLog } from "../src/telemetry/usage.js";
import { AccountStore } from "../src/account/store.js";
import { agentRoute } from "../src/agent/http.js";

const KEYS = ["id", "kind", "at", "ms", "source", "ok", "error_code", "name", "from_version", "ax", "screen", "helper"];
const WORDS = "打开 Zqxvbn 应用，点开它的设置";

function usageLog({ token = "osd_test", usage_log } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-onb-"));
  const store = new AccountStore(join(dir, "account.json"));
  store.save({ token, account: { user_id: "u1" }, ...(usage_log !== undefined && { usage_log }) });
  const account = { store, get token() { return store.load().token ?? null; }, api: { base: "https://example.invalid" } };
  const file = join(dir, "usage-queue.jsonl");
  const usage = new UsageLog({ account, file, device: () => ({}), pending: join(dir, "pending.jsonl"), deps: { fetch: async () => { throw new Error("offline"); } } });
  const lines = () => existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { usage, lines, dir };
}

test("seen and started carry only the allowed fields, ok and no code", () => {
  for (const name of ["onboarding_own_seen", "onboarding_own_started"]) {
    const r = onboardingRecord({ name, at: Date.parse("2026-12-25T01:00:00Z") });
    assert.deepEqual(Object.keys(r), KEYS);
    assert.equal(r.kind, "event");
    assert.equal(r.ok, true);
    assert.equal(r.error_code, null);
    assert.equal(r.source, "app");
    assert.equal(r.at, "2026-12-25T01:00:00.000Z");
  }
  assert.deepEqual(ONBOARDING_EVENTS, ["onboarding_own_seen", "onboarding_own_started", "onboarding_own_done"]);
  assert.throws(() => onboardingRecord({ name: "onboarding_own_typed" }), /unknown onboarding event/);
});

test("done takes ok and the code from the run itself, never its words", () => {
  const good = onboardingRecord({ name: "onboarding_own_done", run: { result: { ok: true, state: "done" }, message: "已打开文件资源管理器" } });
  assert.equal(good.ok, true);
  assert.equal(good.error_code, null);
  const bad = onboardingRecord({ name: "onboarding_own_done", run: { result: { ok: false, state: "error" }, message: `Zqxvbn: element not found. ${WORDS}` } });
  assert.equal(bad.ok, false);
  assert.equal(bad.error_code, "not_found");
  const vague = { result: { ok: false, state: "error" }, message: "No app named Zqxvbn was found" };
  assert.equal(onboardingRecord({ name: "onboarding_own_done", run: vague }).error_code, runRecord({ ...vague, at: Date.now() }).error_code);
  const stopped = onboardingRecord({ name: "onboarding_own_done", run: { result: { ok: false, state: "stopped" } } });
  assert.equal(stopped.error_code, "aborted");
  const missing = onboardingRecord({ name: "onboarding_own_done" });
  assert.equal(missing.ok, false);
  for (const r of [good, bad, stopped]) assert.ok(!JSON.stringify(r).includes("Zqxvbn") && !JSON.stringify(r).includes("资源管理器"));
});

test("the usage log keeps the events only while it is on", () => {
  const on = usageLog();
  on.usage.event(onboardingRecord({ name: "onboarding_own_seen" }));
  assert.equal(on.lines().length, 1);
  const off = usageLog({ usage_log: false });
  off.usage.event(onboardingRecord({ name: "onboarding_own_seen" }));
  assert.equal(off.lines().length, 0);
  assert.equal(existsSync(join(off.dir, "pending.jsonl")), false);
});

function call(runs, path, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method: "POST", headers: { "content-type": "application/json" } });
  return new Promise((resolve) => {
    const res = { writeHead(code) { this.code = code; }, end(s) { resolve({ code: this.code, body: JSON.parse(s) }); } };
    agentRoute(req, res, new URL(`http://127.0.0.1${path}`), runs);
  });
}

function fakeRuns(usage, outcome) {
  let finish;
  const run = { id: "r1", threadId: "t1", closed: new Promise((r) => { finish = r; }) };
  const runs = {
    rt: { usage, cfg: {} },
    provider() { throw new Error("no provider in this test"); },
    start(instruction) { this.started = instruction; return run; },
    runs: new Map(), subscribe() {}, // what the scheduler reads (agent.concurrent is on by default)
  };
  return { runs, end: () => { Object.assign(run, outcome); finish(); return run.closed; } };
}

test("POST /agent with onboarding own records started, then done from the run's result", async () => {
  const { usage, lines } = usageLog();
  const { runs, end } = fakeRuns(usage, { result: { ok: false, state: "error" }, endMessage: "Zqxvbn settings button not found" });
  const r = await call(runs, "/agent", { instruction: WORDS, thread: "new", onboarding: "own" });
  assert.equal(r.code, 200);
  assert.deepEqual(lines().map((x) => x.name), ["onboarding_own_started"]);
  await end();
  await new Promise((r) => setImmediate(r));
  const done = lines()[1];
  assert.equal(done.name, "onboarding_own_done");
  assert.equal(done.ok, false);
  assert.equal(done.error_code, "not_found");
  assert.ok(!readFileSync(usage.file, "utf8").includes("Zqxvbn"));
});

test("POST /agent without onboarding records nothing; /agent/onboarding records seen", async () => {
  const { usage, lines } = usageLog();
  const { runs, end } = fakeRuns(usage, { result: { ok: true, state: "done" } });
  await call(runs, "/agent", { instruction: "open Calculator", thread: "new" });
  await end();
  assert.equal(lines().length, 0);
  const seen = await call(runs, "/agent/onboarding", { event: "seen" });
  assert.deepEqual(seen, { code: 200, body: { ok: true } });
  assert.deepEqual(lines().map((x) => x.name), ["onboarding_own_seen"]);
  const bad = await call(runs, "/agent/onboarding", { event: "typed" });
  assert.equal(bad.code, 400);
});
