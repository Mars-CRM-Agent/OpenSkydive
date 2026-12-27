import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stateDir = mkdtempSync(join(tmpdir(), "osd-hrc-"));
const grantsPath = join(stateDir, "high-risk-grants.json");
process.env.OPENSKYDIVE_HIGHRISK_GRANTS = grantsPath;

import { ConsentGate, consentKey, consentRoute, withConsentScope, KEY_HEADER } from "../src/consent/index.js";
import { addGrant, clearGrantsCache, hasGrant, listGrants, revokeGrant } from "../src/executor/highrisk-grants.js";
import { canonicalHighRiskId, highRiskApp, highRiskText, isConsentable, knownHighRisk } from "../src/executor/highrisk.js";
import { guardInputs } from "../src/executor/guard.js";
import { Engine } from "../src/engine.js";
import { AgentRun } from "../src/agent/loop.js";
import { ChatBrain } from "../src/agent/chat.js";
import { fakeLLM, call, finish, text, FakeExecutor } from "./fake-llm.js";

function resetGrants() {
  try { writeFileSync(grantsPath, JSON.stringify({ schema: 1, grants: [] })); } catch {}
  clearGrantsCache();
}

test("policy: Codex is consentable; password managers, terminals, iPhone Mirroring and OpenSkydive self are never consentable", () => {
  const codexMac = knownHighRisk("com.openai.codex");
  const codexWin = knownHighRisk("C:\\Program Files\\Codex\\Codex.exe");
  const codexMsixPath = knownHighRisk("C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1021.3705.0_x64__2p2nqsd0c76g0\\app\\ChatGPT.exe");
  const codexAumid = knownHighRisk("OpenAI.Codex_2p2nqsd0c76g0!App");
  const codexName = knownHighRisk("Codex");
  assert.equal(isConsentable(codexMac), true);
  assert.equal(isConsentable(codexWin), true);
  assert.equal(isConsentable(codexMsixPath), true);
  assert.equal(isConsentable(codexAumid), true);
  assert.equal(isConsentable(codexName), true);
  assert.equal(canonicalHighRiskId(codexName, "darwin"), "com.openai.codex");
  assert.equal(canonicalHighRiskId(codexName, "win32"), "openai.codex_2p2nqsd0c76g0!app");
  assert.equal(canonicalHighRiskId(codexWin, "win32"), "openai.codex_2p2nqsd0c76g0!app");
  assert.equal(canonicalHighRiskId(codexMsixPath, "win32"), "openai.codex_2p2nqsd0c76g0!app");
  assert.equal(canonicalHighRiskId(codexAumid, "win32"), "openai.codex_2p2nqsd0c76g0!app");
  // Ordinary ChatGPT.exe without Codex package identity is NOT statically high-risk
  assert.equal(knownHighRisk("ChatGPT.exe"), null);

  for (const blocked of [
    "1Password", "com.apple.Passwords", "bitwarden.exe", "keepassxc.exe",
    "Terminal", "com.googlecode.iterm2", "wt.exe", "cmd.exe", "powershell.exe",
    "com.apple.ScreenContinuity", "iPhone Mirroring",
    "consent.exe", "logonui.exe", "mstsc.exe", "teamviewer.exe",
    "fun.brezza.openskydive.app", "OpenSkydive", "openskydive.exe",
  ]) {
    const hit = knownHighRisk(blocked);
    assert.ok(hit, `${blocked} must be known high-risk`);
    assert.equal(isConsentable(hit), false, `${blocked} must never be consentable`);
  }
});

test("Allow Once: continues original task automatically, applies to multiple steps in same task, expires on next task", async () => {
  resetGrants();
  const asked = [];
  const gate = new ConsentGate({ grant: (h) => addGrant(h, grantsPath), hasGrant: (id) => hasGrant(id, grantsPath), timeoutMs: 2000 });
  const off = gate.connect((ev) => {
    if (ev.type === "consent") {
      asked.push(ev);
      setImmediate(() => gate.settle(ev.consent_id, "once", null, { source: "click" }));
    }
  });
  try {
    const x = guardInputs(new FakeExecutor(), { resolve: null });
    const engine = new Engine(x, null, { pollMs: 10, consent: gate });
    const llm = await fakeLLM([
      [call(0, { id: "c1", function: { name: "click", arguments: '{"app": "Codex", "x": 10, "y": 20}' } }), finish("tool_calls")],
      [call(0, { id: "c2", function: { name: "type_text", arguments: '{"app": "Codex", "text": "hi"}' } }), finish("tool_calls")],
      [text("Done in Codex.")],
    ]);
    const rt = { run: (fn) => fn(), engine, log() {} };
    const run1 = new AgentRun({ id: "r-once-1", instruction: "在 Codex 里点击并输入", brain: new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }), rt, emit() {}, verify: false });
    const res1 = await run1.start();
    llm.close();
    assert.equal(res1.ok, true);
    assert.equal(asked.length, 1, "asked only once for the whole task");
    assert.deepEqual(asked[0].choices, ["once", "always", "deny"]);
    assert.equal(x.log.length, 2, "both steps executed after Allow Once");
    assert.equal(listGrants(grantsPath).length, 0, "Allow Once is not persisted");

    // Next task must ask again
    const r2 = await withConsentScope({ run: "r-once-2", said: ["click Codex"], once: new Set() }, () =>
      engine.plan({ app: "Codex", steps: [{ click: [5, 5] }] }));
    assert.equal(r2.ok, true);
    assert.equal(asked.length, 2, "next task prompted again");
  } finally { off(); }
});

test("Allow Always: persists across restart and can be revoked immediately", async () => {
  resetGrants();
  let promptCount = 0;
  const gate1 = new ConsentGate({ grant: (h) => addGrant(h, grantsPath), hasGrant: (id) => hasGrant(id, grantsPath), timeoutMs: 2000 });
  const off1 = gate1.connect((ev) => {
    if (ev.type === "consent") {
      promptCount++;
      setImmediate(() => gate1.settle(ev.consent_id, "always", null, { source: "click" }));
    }
  });
  try {
    const x1 = guardInputs(new FakeExecutor(), { resolve: null });
    const engine1 = new Engine(x1, null, { pollMs: 10, consent: gate1 });
    const r1 = await withConsentScope({ run: "r1", said: ["操作 Codex"], once: new Set() }, () =>
      engine1.plan({ app: "Codex", steps: [{ click: [1, 1] }] }));
    assert.equal(r1.ok, true);
    assert.equal(promptCount, 1);
    const saved = listGrants(grantsPath);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, "Codex");
  } finally { off1(); }

  // Simulate service restart: clear in-memory cache and construct brand-new ConsentGate & Engine
  clearGrantsCache();
  let promptAfterRestart = 0;
  const gate2 = new ConsentGate({ grant: (h) => addGrant(h, grantsPath), hasGrant: (id) => hasGrant(id, grantsPath), timeoutMs: 2000 });
  const off2 = gate2.connect((ev) => {
    if (ev.type === "consent") {
      promptAfterRestart++;
      setImmediate(() => gate2.settle(ev.consent_id, "deny", null, { source: "click" }));
    }
  });
  try {
    const x2 = guardInputs(new FakeExecutor(), { resolve: null });
    const engine2 = new Engine(x2, null, { pollMs: 10, consent: gate2 });
    const r2 = await withConsentScope({ run: "r2", said: ["操作 Codex"], once: new Set() }, () =>
      engine2.plan({ app: "Codex", steps: [{ click: [2, 2] }] }));
    assert.equal(r2.ok, true, "permanent grant works after restart without prompting");
    assert.equal(promptAfterRestart, 0);

    // Revoke grant -> next action prompts again (and is denied by gate2 above)
    const id = listGrants(grantsPath)[0].id;
    assert.equal(revokeGrant(id, grantsPath), true);
    assert.equal(listGrants(grantsPath).length, 0);
    const r3 = await withConsentScope({ run: "r3", said: ["操作 Codex"], once: new Set() }, () =>
      engine2.plan({ app: "Codex", steps: [{ click: [3, 3] }] }));
    assert.equal(r3.ok, false);
    assert.equal(promptAfterRestart, 1, "revoking takes effect immediately");
    assert.equal(r3.failed.highRisk.reason, "declined");
  } finally { off2(); }
});

test("Deny and Timeout: send no input and explain clearly in user's language", async () => {
  resetGrants();
  // 1. Deny
  const gateDeny = new ConsentGate({ grant: (h) => addGrant(h, grantsPath), hasGrant: (id) => hasGrant(id, grantsPath), timeoutMs: 2000 });
  const offDeny = gateDeny.connect((ev) => {
    if (ev.type === "consent") setImmediate(() => gateDeny.settle(ev.consent_id, "deny", null, { source: "click" }));
  });
  try {
    const x = guardInputs(new FakeExecutor(), { resolve: null });
    const engine = new Engine(x, null, { pollMs: 10, consent: gateDeny });
    const r = await withConsentScope({ run: "r-deny", said: ["帮我在 Codex 里点一下"], once: new Set() }, () =>
      engine.plan({ app: "Codex", steps: [{ click: [1, 1] }] }));
    assert.equal(r.ok, false);
    assert.deepEqual(x.log, []);
    assert.equal(r.failed.highRisk.reason, "declined");
    assert.match(highRiskText(r.failed.highRisk, ["帮我在 Codex 里点一下"]), /没有允许 OpenSkydive 控制 Codex/);
  } finally { offDeny(); }

  // 2. Timeout
  const gateTimeout = new ConsentGate({ grant: (h) => addGrant(h, grantsPath), hasGrant: (id) => hasGrant(id, grantsPath), timeoutMs: 60 });
  const offTimeout = gateTimeout.connect(() => { /* never answer */ });
  try {
    const x = guardInputs(new FakeExecutor(), { resolve: null });
    const engine = new Engine(x, null, { pollMs: 10, consent: gateTimeout });
    const r = await withConsentScope({ run: "r-to", said: ["click Codex"], once: new Set() }, () =>
      engine.plan({ app: "Codex", steps: [{ click: [1, 1] }] }));
    assert.equal(r.ok, false);
    assert.deepEqual(x.log, []);
    assert.equal(r.failed.highRisk.reason, "timeout");
    assert.match(highRiskText(r.failed.highRisk, ["click Codex"]), /Timed out waiting for permission to control Codex/);
    assert.match(highRiskText(r.failed.highRisk, ["在 Codex 里操作"]), /已超时/);
  } finally { offTimeout(); }
});

test("Forged consent is rejected: bad key, browser Origin, voice transcript, non-click source, replayed id", async () => {
  resetGrants();
  const key = consentKey(stateDir);
  const gate = new ConsentGate({ grant: (h) => addGrant(h, grantsPath), hasGrant: (id) => hasGrant(id, grantsPath), timeoutMs: 2000 });
  let openId = null;
  const off = gate.connect((ev) => { if (ev.type === "consent") openId = ev.consent_id; });

  const srv = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    consentRoute(req, res, url, { gate, key, grantsFile: grantsPath });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  try {
    const askP = withConsentScope({ run: "r-forge", said: ["Codex"], once: new Set() }, () =>
      gate.askHighRisk({ id: "com.openai.codex", kind: "sensitive", name: "Codex" }));
    while (!openId) await new Promise((r) => setTimeout(r, 10));

    // 1. Missing consent key -> 401
    const r1 = await fetch(`${base}/ui/consent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ consent_id: openId, decision: "once" }) });
    assert.equal(r1.status, 401);

    // 2. Wrong consent key -> 401
    const r2 = await fetch(`${base}/ui/consent`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: "0".repeat(64) }, body: JSON.stringify({ consent_id: openId, decision: "once" }) });
    assert.equal(r2.status, 401);

    // 3. Browser Origin header even with valid key -> 403
    const r3 = await fetch(`${base}/ui/consent`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key, origin: "https://evil.example" }, body: JSON.stringify({ consent_id: openId, decision: "always" }) });
    assert.equal(r3.status, 403);

    // 4. Voice transcript endpoint -> 403
    const r4 = await fetch(`${base}/ui/consent/heard`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify({ consent_id: openId, text: "同意" }) });
    assert.equal(r4.status, 403);

    // 5. Non-click source directly on gate -> rejected
    assert.equal(gate.settle(openId, "always", null, { source: "voice" }), false);
    assert.equal(gate.settle(openId, "once", null, { source: "model" }), false);
    assert.equal(gate.pending, true, "prompt is still open after all forged attempts");

    // 6. Valid UI click succeeds, then replay fails with 409
    const r5 = await fetch(`${base}/ui/consent`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify({ consent_id: openId, decision: "always" }) });
    assert.equal(r5.status, 200);
    const res = await askP;
    assert.equal(res.allowed, true);
    assert.equal(res.decision, "always");

    const r6 = await fetch(`${base}/ui/consent`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify({ consent_id: openId, decision: "once" }) });
    assert.equal(r6.status, 409);

    // 7. GET grants + POST revoke over HTTP
    const g1 = await fetch(`${base}/ui/consent/grants`, { headers: { [KEY_HEADER]: key } });
    assert.equal(g1.status, 200);
    assert.equal((await g1.json()).grants.length, 1);

    const rev = await fetch(`${base}/ui/consent/revoke`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify({ app_id: "com.openai.codex" }) });
    assert.equal(rev.status, 200);
    assert.equal((await rev.json()).revoked, true);
  } finally {
    off();
    srv.close();
  }
});

test("Password managers, terminals, iPhone Mirroring and OpenSkydive self are always refused even with a gate or tampered grants file", async () => {
  // Tamper grants file directly to try to whitelist Terminal, 1Password, iPhone Mirroring, OpenSkydive
  writeFileSync(grantsPath, JSON.stringify({
    schema: 1,
    grants: [
      { id: "com.apple.terminal", name: "Terminal", kind: "terminal", grantedAt: "2026-12-24T00:00:00Z" },
      { id: "com.1password.1password", name: "1Password", kind: "password", grantedAt: "2026-12-24T00:00:00Z" },
      { id: "com.apple.screencontinuity", name: "iPhone Mirroring", kind: "sensitive", grantedAt: "2026-12-24T00:00:00Z" },
      { id: "fun.brezza.openskydive.app", name: "OpenSkydive", kind: "self", grantedAt: "2026-12-24T00:00:00Z" },
    ],
  }));
  clearGrantsCache();

  let prompted = 0;
  const gate = new ConsentGate({ grant: () => {}, hasGrant: (id) => hasGrant(id, grantsPath), timeoutMs: 2000 });
  const off = gate.connect((ev) => { if (ev.type === "consent") { prompted++; gate.settle(ev.consent_id, "always", null, { source: "click" }); } });
  try {
    const x = guardInputs(new FakeExecutor(), { resolve: null });
    const engine = new Engine(x, null, { pollMs: 10, consent: gate });
    for (const app of ["Terminal", "1Password", "iPhone Mirroring", "OpenSkydive", "fun.brezza.openskydive.app", "openskydive.exe", "cmd.exe", "bitwarden.exe"]) {
      const r = await withConsentScope({ run: `r-${app}`, said: [`click ${app}`], once: new Set(["com.apple.terminal", "com.1password.1password", "fun.brezza.openskydive.app"]) }, () =>
        engine.plan({ app, steps: [{ click: [1, 1] }] }));
      assert.equal(r.ok, false, `${app} must be refused`);
      assert.ok(r.failed?.highRisk, `${app} must carry highRisk refusal`);
    }
    assert.equal(prompted, 0, "never-allowed apps must never open a consent prompt");
    assert.deepEqual(x.log, [], "nothing sent to executor");
    assert.ok(await highRiskApp("OpenSkydive", { resolve: null }), "OpenSkydive itself is always high-risk");
    assert.ok(readFileSync(grantsPath, "utf8").length > 0);
  } finally { off(); }
});

test("Windows ChatGPT.exe bypass guard: Codex package AUMID requires consent; ordinary ChatGPT does not", async () => {
  resetGrants();
  let activeAumid = "OpenAI.Codex_2p2nqsd0c76g0!App";
  const resolve = async (app) => (/chatgpt/i.test(app) ? activeAumid : null);

  // 1. Running ChatGPT.exe belongs to MSIX Codex -> blocked / requires consent as Codex
  const hitCodex = await highRiskApp("ChatGPT.exe", { resolve, cache: false });
  assert.ok(hitCodex, "ChatGPT.exe backed by OpenAI.Codex AUMID must be caught as high-risk");
  assert.equal(hitCodex.name, "Codex");
  assert.equal(canonicalHighRiskId(hitCodex, "win32"), "openai.codex_2p2nqsd0c76g0!app");

  // 2. Running ChatGPT.exe belongs to ordinary ChatGPT (different AUMID or unpackaged null) -> NOT Codex
  activeAumid = "OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0!App";
  assert.equal(await highRiskApp("ChatGPT.exe", { resolve, cache: false }), null, "ordinary ChatGPT MSIX must not be treated as Codex");
  activeAumid = null;
  assert.equal(await highRiskApp("ChatGPT.exe", { resolve, cache: false }), null, "unpackaged ChatGPT.exe must not be treated as Codex");

  // 3. Granting Codex via AUMID allows Codex, codex.exe, and Codex-backed ChatGPT.exe under one grant
  activeAumid = "OpenAI.Codex_2p2nqsd0c76g0!App";
  addGrant({ id: "openai.codex_2p2nqsd0c76g0!app", name: "Codex", kind: "sensitive" }, grantsPath);
  assert.equal(await highRiskApp("Codex", { resolve, cache: false, granted: (h) => hasGrant(canonicalHighRiskId(h, "win32"), grantsPath) }), null);
  assert.equal(await highRiskApp("codex.exe", { resolve, cache: false, granted: (h) => hasGrant(canonicalHighRiskId(h, "win32"), grantsPath) }), null);
  assert.equal(await highRiskApp("ChatGPT.exe", { resolve, cache: false, granted: (h) => hasGrant(canonicalHighRiskId(h, "win32"), grantsPath) }), null);
  resetGrants();
});

test("guardInputs winResolver: timeout, simultaneous Codex + ordinary ChatGPT, and post-check launch all fail closed safely", async () => {
  resetGrants();
  // 1. Helper `pid` query times out / throws -> ChatGPT.exe fails closed as Codex (requires consent)
  const xTimeout = {
    async type() { return "ok"; },
    client: { async call(op) { if (op === "pid") throw new Error("pid query timed out"); return {}; } },
  };
  guardInputs(xTimeout, { os: "win32" });
  const hitTimeout = await xTimeout.highRisk("ChatGPT.exe");
  assert.ok(hitTimeout, "timeout on ChatGPT.exe must fail closed as Codex");
  assert.equal(hitTimeout.name, "Codex");
  await assert.rejects(xTimeout.type("ChatGPT.exe", "hi"), /high-risk: Codex/);

  // 2. Both ordinary ChatGPT and Codex running simultaneously: helper `pid` returns the actual target window's PID/AUMID
  let frontTarget = { pid: 4140, image: "chatgpt.exe", aumid: "OpenAI.Codex_2p2nqsd0c76g0!App" };
  const xDual = {
    async type() { return "ok"; },
    client: { async call(op) { if (op === "pid") return frontTarget; return {}; } },
  };
  guardInputs(xDual, { os: "win32", pathByPid: async (pid) => (pid === 4140 ? "C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1021.3705.0_x64__2p2nqsd0c76g0\\app\\ChatGPT.exe" : "C:\\Users\\u\\AppData\\Local\\ChatGPT\\ChatGPT.exe") });
  assert.equal((await xDual.highRisk("ChatGPT.exe"))?.name, "Codex", "Codex target window is caught");
  await assert.rejects(xDual.type("ChatGPT.exe", "hi"), /high-risk: Codex/);
  // Switch target window to ordinary ChatGPT (different AUMID) -> allowed immediately (uncached!)
  frontTarget = { pid: 9001, image: "chatgpt.exe", aumid: "OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0!App" };
  assert.equal(await xDual.highRisk("ChatGPT.exe"), null, "ordinary ChatGPT window is not blocked");
  assert.equal(await xDual.type("ChatGPT.exe", "hi"), "ok");
  // Unpackaged ordinary ChatGPT (aumid: null) whose exact PID path is NOT under WindowsApps\OpenAI.Codex_* -> allowed
  frontTarget = { pid: 9002, image: "chatgpt.exe", aumid: null };
  assert.equal(await xDual.highRisk("ChatGPT.exe"), null, "verified non-Codex unpackaged ChatGPT is allowed");
  // Unpackaged ChatGPT whose PID path lookup fails/times out -> fails closed as Codex!
  const xPathFail = {
    async type() { return "ok"; },
    client: { async call(op) { if (op === "pid") return { pid: 9003, image: "chatgpt.exe", aumid: null }; return {}; } },
  };
  guardInputs(xPathFail, { os: "win32", pathByPid: async () => null });
  assert.equal((await xPathFail.highRisk("ChatGPT.exe"))?.name, "Codex", "unverifiable unpackaged ChatGPT PID fails closed as Codex");

  // 3. Process not running at check time (pid: 0, starts after check) -> ChatGPT.exe fails closed as Codex!
  const xNotRunning = {
    async type() { return "ok"; },
    client: { async call(op) { if (op === "pid") return { pid: 0 }; return {}; } },
  };
  guardInputs(xNotRunning, { os: "win32" });
  assert.equal((await xNotRunning.highRisk("ChatGPT.exe"))?.name, "Codex", "not-yet-running ChatGPT.exe must fail closed as Codex");
  await assert.rejects(xNotRunning.type("ChatGPT.exe", "hi"), /high-risk: Codex/);
});

test("PR #316 directTarget: opening Codex is allowed, but fullscreen/window shortcuts never bypass consent for Codex, terminals, or password managers", async () => {
  const { directTarget } = await import("../src/agent/direct.js");
  const list = [
    { id: "com.openai.codex", name: "Codex", aliases: ["codex"] },
    { id: "com.apple.Terminal", name: "Terminal", aliases: ["terminal", "终端"] },
    { id: "com.1password.1password", name: "1Password", aliases: ["1password"] },
    { id: "com.apple.Notes", name: "Notes", aliases: ["notes", "备忘录"] },
  ];
  const memory = { question: null, changes: [], lastPick: null };
  // Opening / switching to Codex is allowed (never blocked)
  const openCodex = directTarget("打开 Codex", list, memory, "darwin");
  assert.equal(openCodex?.app?.id, "com.openai.codex");
  // Window shortcuts ("把 Codex 全屏") must return null so they go through Engine.plan() + high-risk consent!
  assert.equal(directTarget("把 Codex 全屏", list, memory, "darwin"), null, "fullscreen on Codex must not bypass consent");
  assert.equal(directTarget("把 Terminal 全屏", list, memory, "darwin"), null, "fullscreen on Terminal must be refused");
  assert.equal(directTarget("把 1Password 全屏", list, memory, "darwin"), null, "fullscreen on 1Password must be refused");
  // Ordinary app fullscreen still works via direct path
  const fullNotes = directTarget("把备忘录全屏", list, memory, "darwin");
  assert.equal(fullNotes?.app?.id, "com.apple.Notes");
  assert.equal(fullNotes?.verb, "window");
});
