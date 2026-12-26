// A decider that cannot start says so early, with the real reason (founder item 813): agy waiting for a sign-in,
// Claude Code retrying an API address nobody answers. A slow but working start is never reported as failed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { ClaudeDecider } from "../src/agent/claude-decider.js";
import { AntigravityDecider } from "../src/agent/antigravity-decider.js";
import { readEvent, retryWatch, NO_ANSWER_RETRIES, session as claudeSession } from "../src/channel/claude-headless.js";
import { claudeApiBase, reach, hostOf, DEFAULT_API } from "../src/channel/api-reach.js";
import { session, AUTH_WAIT } from "../src/channel/antigravity.js";

const flare = { name: "openskydive-cloud", baseUrl: "https://g/v1", model: "Mars-2.0 Flare" };
function makeRuns(agent = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-ff-"));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ providers: [flare], agent }));
  const rt = { cfg: { file: join(dir, "config.json"), provider: flare, providers: [flare], agent, logDir: dir }, engine: { x: {} }, log() {} };
  return new RunManager(rt, { planner: () => { throw new Error("no model turn expected"); } });
}
// A launcher that prints one start-up failure on stderr; records whether it was stopped.
function failingSpawn(line, spawned) {
  return () => {
    const child = new EventEmitter();
    child.kill = () => { child.killed = true; child.emit("exit", 0); };
    child.stdin = { end() {} };
    child.stderr = new EventEmitter();
    child.stderr.setEncoding = () => {};
    spawned.push(child);
    setTimeout(() => child.stderr.emit("data", `${line}\n`), 5);
    return child;
  };
}

test("claude's api_retry events are read; NO_ANSWER_RETRIES answerless retries check the address, a dead one fails the start-up", async () => {
  assert.deepEqual(readEvent(JSON.stringify({ type: "system", subtype: "api_retry", attempt: 2, error: "unknown", error_status: null }), {}).retry, { attempt: 2, status: null });
  const logs = [];
  let killed = 0, checked = 0;
  const state = {};
  const on = retryWatch(state, { api: { url: "https://api5.ai", from: "env" }, log: (m) => logs.push(m), kill: () => killed++, check: async () => { checked++; return { ok: false, why: "ENOTFOUND" }; } });
  for (let i = 1; i < NO_ANSWER_RETRIES; i++) on({ status: null });
  on({ status: 529 }); // an HTTP answer (overloaded): the address works, start counting again
  for (let i = 1; i < NO_ANSWER_RETRIES; i++) on({ status: null });
  assert.equal(checked, 0);
  await on({ status: null });
  assert.equal(checked, 1);
  assert.equal(killed, 1);
  assert.ok(logs.includes("claude start-up failed: unreachable: api5.ai (env): ENOTFOUND; address from ANTHROPIC_BASE_URL"), logs.join("\n"));
});

test("an address that answers leaves a slow start alone, and a ready session is never checked", async () => {
  let killed = 0;
  const state = {};
  const on = retryWatch(state, { api: { url: DEFAULT_API, from: "default" }, log() {}, kill: () => killed++, check: async () => ({ ok: true, status: 404 }) });
  for (let i = 0; i < NO_ANSWER_RETRIES; i++) await on({ status: null });
  assert.equal(killed, 0);
  assert.equal(state.noAnswer, 0);
  state.ready = true;
  for (let i = 0; i < 5; i++) assert.equal(on({ status: null }), undefined);
});

test("Claude Code's API address: environment, then its user settings, then Anthropic's; reach reports codes and timeouts", async () => {
  assert.equal(hostOf("https://user:secret@r.example:8443/v1/x?key=k"), "r.example");
  assert.equal(hostOf("user:secret@r.example:8443/v1?key=k"), "r.example");
  assert.deepEqual(claudeApiBase({ ANTHROPIC_BASE_URL: "https://r.example" }), { url: "https://r.example", from: "env" });
  const read = (f) => { assert.match(f, /cfg[\\/]settings\.json$/); return JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://s.example" } }); };
  assert.deepEqual(claudeApiBase({ CLAUDE_CONFIG_DIR: "cfg" }, read), { url: "https://s.example", from: "settings" });
  assert.deepEqual(claudeApiBase({ CLAUDE_CONFIG_DIR: "cfg" }, () => { throw new Error("none"); }), { url: DEFAULT_API, from: "default" });
  assert.deepEqual(await reach("https://x", { fetchFn: async () => ({ status: 401 }) }), { ok: true, status: 401 });
  const err = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
  assert.deepEqual(await reach("https://x", { fetchFn: async () => { throw err; } }), { ok: false, why: "ENOTFOUND" });
  const slow = (u, o) => new Promise((_, no) => o.signal.addEventListener("abort", () => no(o.signal.reason)));
  assert.deepEqual(await reach("https://x", { fetchFn: slow, timeoutMs: 20 }), { ok: false, why: "no answer in 0.02 s" });
});

test("a dead relay: the switch fails at once with the address and what to do, and the launcher is stopped", async () => {
  for (const [zh, say, re] of [[true, "切换 MCP 模式，接 Claude Code。", /^连不上 Claude Code 的中转站 api5\.ai，没有切换。请更换或删除这个地址再试。$/],
    [false, "Switch to MCP mode with Claude Code.", /^Can't reach Claude Code's relay api5\.ai, so nothing changed\. Change or remove that address, then try again\.$/]]) {
    const runs = makeRuns({ decider: "local" });
    const spawned = [];
    runs.claude = new ClaudeDecider({ channel: runs.channel, spawnFn: failingSpawn("openskydive claude: claude start-up failed: unreachable: api5.ai (env): ENOTFOUND", spawned), ready: async () => ({ ok: true }) });
    const t0 = Date.now();
    const r = await runs.start(say).closed;
    assert.equal(r.ok, false);
    assert.match(r.text, re, r.text);
    assert.ok(Date.now() - t0 < 2000);
    assert.equal(spawned[0].killed, true, "the launcher stops: no retry loop");
    assert.equal(runs.claude.running(), false);
    assert.notEqual(runs.deciderInfo().decider, "mcp");
  }
  const runs = makeRuns({ decider: "local" });
  runs.claude = new ClaudeDecider({ channel: runs.channel, spawnFn: failingSpawn("claude start-up failed: unreachable: api.anthropic.com (default): no answer in 8 s", []), ready: async () => ({ ok: true }) });
  assert.match((await runs.start("切换 MCP 模式，接 Claude Code。").closed).text, /^连不上 api\.anthropic\.com，没有切换。请检查网络后再试。$/);
});

test("agy waiting for a browser sign-in: the start-up fails within a second, said as not signed in, agy stopped", async () => {
  assert.ok(AUTH_WAIT.test("Waiting for authentication (timeout 60s)..."));
  assert.ok(AUTH_WAIT.test("Error: authentication required. Run 'agy' to log in, then retry."));
  process.env.OPENSKYDIVE_LOG_DIR = mkdtempSync(join(tmpdir(), "osd-ff-agy-"));
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(process.env.OPENSKYDIVE_LOG_DIR, "antigravity"), { recursive: true });
  const fake = "process.stderr.write('Sign in: https://accounts.example/o/oauth2/auth?x=1\\nWaiting for authentication (timeout 60s)...\\n'); setTimeout(() => {}, 60000);";
  const logs = [];
  const t0 = Date.now();
  const code = await session({ agy: process.execPath, args: ["-e", fake], base: "http://127.0.0.1:9", headers: {}, log: (m) => logs.push(m), version: "t", port: 9, warmup: "hi" });
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
  assert.notEqual(code, undefined);
  assert.ok(logs.includes("start-up failed: not signed in: agy is waiting for a sign-in (run agy to sign in)"), logs.join("\n"));
  assert.ok(!logs.some((l) => /accounts\.example/.test(l)), "the sign-in link is not logged");
  const runs = makeRuns({ decider: "local" });
  const spawned = [];
  runs.antigravity = new AntigravityDecider({ channel: runs.channel, spawnFn: failingSpawn(`openskydive antigravity: ${logs.find((l) => l.startsWith("start-up failed"))}`, spawned), ready: async () => ({ ok: true }) });
  const r = await runs.start("切换 MCP 模式，接 Antigravity。").closed;
  assert.match(r.text, /^Antigravity 还没登录，所以没切换。在终端运行 agy 登录/);
  assert.equal(spawned[0].killed, true);
});

test("claude or agy ending before the start-up turn answered: the start-up fails at once with its last error line", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-ff-exit-"));
  const die = "process.stderr.write('warming up\\nError: something broke in the install\\n'); process.exit(3);";
  const logs = [];
  const t0 = Date.now();
  await claudeSession({ bin: process.execPath, args: ["-e", die], base: "http://127.0.0.1:9", headers: {}, log: (m) => logs.push(m), version: "t", port: 9, cwd: dir });
  assert.ok(Date.now() - t0 < 5000);
  assert.ok(logs.includes("claude start-up failed: claude exited (3) before answering: Error: something broke in the install"), logs.join("\n"));
  const agyLogs = [];
  await session({ agy: process.execPath, args: ["-e", die], base: "http://127.0.0.1:9", headers: {}, log: (m) => agyLogs.push(m), version: "t", port: 9, warmup: "hi" });
  assert.ok(agyLogs.includes("start-up failed: agy exited (3) before answering: Error: something broke in the install"), agyLogs.join("\n"));
});
