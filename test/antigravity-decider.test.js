// Antigravity started by the service as the command bar's decider (antigravity-decider.js, agent-decider.js,
// antigravity-headless.js): the same path as Claude Code, reported only once attached, a failed start-up said at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { AntigravityDecider, agyReady } from "../src/agent/antigravity-decider.js";
import { ClaudeDecider } from "../src/agent/claude-decider.js";
import { serviceDecider, autoAgentOf } from "../src/agent/agent-decider.js";
import { mcpLead } from "../src/agent/decider-hooks.js";
import { warmupResult } from "../src/channel/antigravity.js";

const flare = { name: "openskydive-cloud", baseUrl: "https://g/v1", model: "Mars-2.0 Flare" };
const SAY = "切换 MCP 模式，接 Antigravity。";

function makeRuns(agent = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-agy-"));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ providers: [flare], agent }));
  const rt = { cfg: { file: join(dir, "config.json"), provider: flare, providers: [flare], agent, logDir: dir }, engine: { x: {} }, log() {} };
  return new RunManager(rt, { planner: () => { throw new Error("no model turn expected"); } });
}

// An agy launcher the service would start: attaches a bridge, or prints a start-up failure on stderr.
function fakeAgy(runs, { missing = null, fail = "" } = {}) {
  const spawned = [];
  const spawnFn = (node, args) => {
    const child = new EventEmitter();
    child.args = args;
    child.kill = () => child.emit("exit", 0);
    child.stdin = { end() {} };
    child.stderr = new EventEmitter();
    child.stderr.setEncoding = () => {};
    spawned.push(child);
    setTimeout(() => {
      if (fail) return child.stderr.emit("data", `openskydive antigravity: start-up failed: ${fail}\n`);
      const b = { id: 9, client: "antigravity/1.6.1", write() {} };
      runs.channel.bridges.push(b);
      for (const w of [...runs.channel.waiters]) w(b);
    }, 5);
    return child;
  };
  runs.antigravity = new AntigravityDecider({ channel: runs.channel, spawnFn, ready: async () => (missing ? { missing } : { ok: true }) });
  runs.claude = new ClaudeDecider({ channel: runs.channel, spawnFn: () => { throw new Error("Claude Code must not start"); }, ready: async () => ({ ok: true }) });
  runs.openSettings = async (pane) => { runs.opened = pane; };
  return spawned;
}

const saved = (runs) => JSON.parse(readFileSync(runs.rt.cfg.file, "utf8")).agent;

test("MCP with Antigravity not connected: its headless launcher starts in the background, reported only once attached", async () => {
  const runs = makeRuns({ decider: "local", claudeAuto: true });
  const spawned = fakeAgy(runs);
  const r = await runs.start(SAY).closed;
  assert.equal(r.ok, true, r.text);
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].args.slice(-2), ["antigravity", "--headless"]);
  assert.match(r.text, /^已切换。现在是只用 MCP 智能体模式，由 Antigravity/);
  const info = runs.deciderInfo();
  assert.equal(info.decider, "mcp");
  assert.equal(info.delegating, true);
  assert.equal(saved(runs).antigravityAuto, true);
  assert.equal(saved(runs).claudeAuto, undefined, "the last agent asked for is the one brought back");
  assert.equal(serviceDecider(runs), runs.antigravity);
  // Said again while attached: at once, nothing new started.
  const again = await runs.start("切换到 MCP 模式，接 Antigravity").closed;
  assert.equal(again.ok, true);
  assert.equal(spawned.length, 1);
  runs.antigravity.stop();
});

test("Antigravity in English, and back to the built-in planner with no model turn", async () => {
  const runs = makeRuns({ decider: "auto" });
  fakeAgy(runs);
  assert.equal((await runs.start("Switch to MCP mode with Antigravity.").closed).ok, true);
  assert.equal(runs.deciderInfo().decider, "mcp");
  const back = await runs.start("切回内置模型。").closed;
  assert.equal(back.ok, true);
  assert.equal(runs.deciderInfo().decider, "local");
  assert.match((await runs.start("现在用的是什么模式？").closed).text, /内置规划器/);
  runs.antigravity.stop();
});

test("agy not installed, not signed in or failing: nothing changes and the reason is said at once", async () => {
  for (const [opts, re] of [[{ missing: "install" }, /Antigravity 还没安装/], [{ fail: "not signed in: run agy to sign in" }, /Antigravity 还没登录.*运行 agy 登录/], [{ fail: "authentication failed or timed out" }, /Antigravity 还没登录.*运行 agy 登录/], [{ fail: "quota exhausted" }, /Antigravity 没有接上命令栏，所以没切换。 \(quota exhausted\)/]]) {
    const runs = makeRuns({ decider: "auto" });
    fakeAgy(runs, opts);
    const t0 = Date.now();
    const r = await runs.start(SAY).closed;
    assert.equal(r.ok, false);
    assert.match(r.text, re);
    assert.ok(Date.now() - t0 < 2000, "a failed start-up ends the wait, not the 120 s attach timeout");
    assert.equal(runs.deciderInfo().decider, "auto", "never mcp with no agent: the user would be locked out");
    if (opts.missing) assert.equal(runs.opened, "agents");
    runs.antigravity.stop();
  }
});

test("locked in mcp with Antigravity wanted: the stand-in names Antigravity", () => {
  const runs = makeRuns({ decider: "mcp", antigravityAuto: true });
  fakeAgy(runs);
  assert.equal(autoAgentOf(runs.rt.cfg.agent), "antigravity");
  assert.equal(serviceDecider(runs), runs.antigravity);
  assert.match(mcpLead(runs, runs.rt.cfg.agent, "十七加二十五")(), /^Antigravity 没接上/);
});

test("the start-up turn: ready on agy's SUCCESS result, a failure printed with agy's error and agy stopped", () => {
  const logs = [];
  const log = (m) => logs.push(m);
  let killed = 0;
  const child = { kill: () => killed++ };
  const state = {};
  assert.equal(warmupResult(JSON.stringify({ event: "init", conversation_id: "c1", init: {} }), state, log, child), undefined);
  assert.equal(warmupResult(JSON.stringify({ event: "result", result: { status: "SUCCESS", duration_seconds: 3.1 } }), state, log, child), true);
  assert.equal(state.ready, true);
  const s2 = {};
  assert.equal(warmupResult(JSON.stringify({ event: "result", result: { status: "ERROR", error: "not signed in" } }), s2, log, child), false);
  assert.equal(killed, 1);
  assert.ok(logs.includes("start-up failed: not signed in"));
});

test("agyReady checks only that agy runs", async () => {
  assert.deepEqual(await agyReady({ exec: async () => ({ error: new Error("ENOENT") }), env: {} }), { missing: "install" });
  assert.deepEqual(await agyReady({ exec: async () => ({ out: "1.6.1\n" }), env: {} }), { ok: true, version: "1.6.1" });
});
