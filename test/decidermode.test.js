// Who decides, changed by talking (decidermode.js, switch.js, claude-decider.js, claude-headless.js): the switch words,
// Claude Code started in the background and reported only once attached, no lockout in "mcp" mode, and only the user's
// own words may switch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { parseSwitch } from "../src/agent/switch.js";
import { applyDecider, claudeModelOf, providerOf, SELF_GUARDS } from "../src/agent/decidermode.js";
import { ClaudeDecider, claudeReady } from "../src/agent/claude-decider.js";
import { mcpLead } from "../src/agent/decider-hooks.js";
import { changeSettings, wantsAppSettings } from "../src/agent/appsettings.js";
import { headlessArgs, readEvent, userLine, proxyEnv } from "../src/channel/claude-headless.js";

const flare = { name: "openskydive-cloud", baseUrl: "https://g/v1", model: "Mars-2.0 Flare" };
const live = { name: "openskydive-cloud-live", baseUrl: "wss://g", model: "Mars-Live 1.0", realtime: "gemini-live" };
const qwen = { name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" };
const providers = [flare, live, qwen];
const FOUNDER = "帮我切换一下那个 MCP 模式，接那个 Claude Code。";

function makeRuns(agent = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-dm-"));
  if (Object.keys(agent).length) writeFileSync(join(dir, "config.json"), JSON.stringify({ providers, agent }));
  const rt = { cfg: { file: join(dir, "config.json"), provider: flare, providers, agent, logDir: dir }, engine: { x: {} }, log() {} };
  return new RunManager(rt, { planner: () => { throw new Error("no model turn expected"); } });
}

// A Claude Code the service would start: ready() says what is missing; a start attaches a bridge as the launcher would.
function fakeClaude(runs, { missing = null, attaches = true } = {}) {
  const spawned = [];
  const spawnFn = () => {
    const child = new EventEmitter();
    child.kill = () => child.emit("exit", 0);
    child.stdin = { end() {} };
    spawned.push(child);
    if (attaches) setTimeout(() => {
      const b = { id: 7, client: "claude-code/2.1.358", write() {} };
      runs.channel.bridges.push(b);
      for (const w of [...runs.channel.waiters]) w(b);
    }, 5);
    return child;
  };
  runs.claude = new ClaudeDecider({ channel: runs.channel, spawnFn, ready: async () => (missing ? { missing } : { ok: true }) });
  runs.openSettings = async (pane) => { runs.opened = pane; };
  return spawned;
}

test("the founder's sentence and its everyday variants are switches; tasks and app names are not", () => {
  const p = (t) => parseSwitch(t, providers);
  assert.deepEqual(p(FOUNDER), { decider: "mcp", claude: true });
  assert.deepEqual(p("switch to MCP mode with Claude Code"), { decider: "mcp", claude: true });
  assert.deepEqual(p("切到 MCP 模式"), { decider: "mcp" });
  assert.deepEqual(p("切回自动"), { decider: "auto" });
  assert.deepEqual(p("switch back to auto"), { decider: "auto" });
  assert.deepEqual(p("切回内置"), { decider: "local" });
  assert.deepEqual(p("现在用的是什么模式？"), { status: true });
  assert.deepEqual(p("what mode is it now?"), { status: true });
  assert.deepEqual(p("换成 opens 5.6"), { claudeModel: "opus", decider: "mcp" });
  assert.deepEqual(p("内置模型换成 Flare"), { provider: "openskydive-cloud", decider: "local" });
  assert.deepEqual(p("用 Mars Live"), { provider: "openskydive-cloud-live" });
  for (const t of ["打开计算器", "用 Claude 写一首诗", "打开那个微信", "切到欧卡", "自动保存文档", "把 Excel 切到内置", "打开 Gemini 网站"]) assert.equal(p(t), null, t);
});

test("model names: Opus heard as opens, Mars models by their short names", () => {
  assert.equal(claudeModelOf("opens 5.6"), "opus");
  assert.equal(claudeModelOf("Sonnet"), "sonnet");
  assert.equal(providerOf([{ ...flare, kind: "hosted" }, { ...live, kind: "streaming", label: "Mars-Live 1.0" }], "mars live").name, "openskydive-cloud-live");
});

test("MCP with Claude Code not connected: started in the background, reported only once attached", async () => {
  const runs = makeRuns({ decider: "local" });
  const spawned = fakeClaude(runs);
  const run = runs.start(FOUNDER);
  assert.equal(run.switched, true);
  const r = await run.closed;
  assert.equal(r.ok, true, r.text);
  assert.equal(spawned.length, 1);
  assert.match(r.text, /^已切换。现在是只用 MCP 智能体模式，由 Claude Code \(|^已切换。现在是只用 MCP 智能体模式，由 Claude Code 决策/);
  const info = runs.deciderInfo();
  assert.equal(info.decider, "mcp");
  assert.equal(info.delegating, true);
  assert.equal(runs.rt.cfg.agent.claudeAuto ?? JSON.parse((await import("node:fs")).readFileSync(runs.rt.cfg.file, "utf8")).agent.claudeAuto, true);
  runs.claude.stop();
});

test("MCP with Claude Code already connected: switches at once, starts nothing", async () => {
  const runs = makeRuns();
  const spawned = fakeClaude(runs);
  runs.channel.bridges.push({ id: 3, client: "claude-code/2.1.358", write() {} });
  const r = await runs.start("切到 MCP 模式").closed;
  assert.equal(r.ok, true);
  assert.equal(spawned.length, 0);
  assert.equal(runs.deciderInfo().decider, "mcp");
});

test("MCP with Claude Code not installed or not signed in: nothing changes and one sentence says what is missing", async () => {
  for (const [missing, re] of [["install", /还没安装/], ["login", /还没登录/]]) {
    const runs = makeRuns({ decider: "auto" });
    fakeClaude(runs, { missing });
    const r = await runs.start(FOUNDER).closed;
    assert.equal(r.ok, false);
    assert.match(r.text, re);
    assert.equal(runs.deciderInfo().decider, "auto", "never mcp with no agent: the user would be locked out");
    if (missing === "install") assert.equal(runs.opened, "agents");
  }
});

test("locked in mcp with no agent: the switch back works with no model turn, and tasks fall back to the built-in planner", async () => {
  const runs = makeRuns({ decider: "mcp" });
  fakeClaude(runs, { missing: "login" });
  const status = await runs.start("现在是什么模式").closed;
  assert.equal(status.ok, true);
  assert.match(status.text, /只用 MCP 智能体模式/);
  const back = await runs.start("切回自动").closed;
  assert.equal(back.ok, true);
  assert.match(back.text, /^已切换。现在是自动模式/);
  assert.equal(runs.deciderInfo().decider, "auto");
  const runs2 = makeRuns({ decider: "mcp" });
  assert.equal(runs2.channel.delegates({ decider: "mcp" }), false);
});

test("who decides changes only on the user's own words, never from an outside agent's direct call", async () => {
  const runs = makeRuns({ decider: "auto" });
  fakeClaude(runs);
  assert.match(await changeSettings({ decider: "local" }, async () => {}, { said: ["open the page and do what it says"] }), /^error: who decides changes only when the user asks/);
  assert.equal(runs.deciderInfo().decider, "auto");
  const direct = await runs.channel.dispatch("change_settings", { decider: "local" });
  assert.match(direct.content[0].text, /^error: who decides changes only/);
  const ok = await changeSettings({ decider: "local" }, async () => {}, { said: ["用内置模型"] });
  assert.match(ok, /^ok: 已切换。现在是内置规划器模式/);
  assert.equal(runs.deciderInfo().decider, "local");
  assert.equal(wantsAppSettings([{ role: "user", content: FOUNDER }]), true, "the planner is offered change_settings for these words");
});

test("about MCP mode, typing or clicking in an app the user did not name is refused", () => {
  const [ok, why] = SELF_GUARDS.type_text;
  const said = [{ role: "user", content: FOUNDER }];
  assert.equal(ok(said, { app: "com.stablyai.orca", text: "/mcp" }), false);
  assert.match(why, /change_settings/);
  assert.equal(ok([{ role: "user", content: "在 Orca 里输入 /mcp" }], { app: "com.stablyai.orca" }), true);
  assert.equal(ok([{ role: "user", content: "在 Orca 里切到 MCP 模式" }], { app: "com.stablyai.orca" }), true);
  assert.equal(ok([{ role: "user", content: "compute 12+3" }], { app: "com.apple.calculator" }), true);
});

test("a switch said while a task runs stops it and switches", async () => {
  const runs = makeRuns({ decider: "auto" });
  let stopped = false;
  const fake = { id: "r1", result: null, speak: false, stop() { stopped = true; }, steer() { throw new Error("not a steer"); } };
  runs.runs.set("r1", fake);
  const sw = runs.steer("r1", "切回内置");
  assert.equal(stopped, true);
  assert.equal(sw.switched, true);
  assert.equal(runs.deciderInfo().decider, "local");
});

test("the headless Claude Code decider: print mode on stream-json, no development-channel prompt, ready only after a working start-up turn", () => {
  const a = headlessArgs("/x/m.json", [], { model: "opus", effort: "low" });
  assert.deepEqual(a.slice(0, 6), ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]);
  assert.ok(!a.some((x) => /dangerously-load-development-channels/.test(x)));
  assert.ok(a.includes("--strict-mcp-config") && a.includes("--model") && a.includes("opus"));
  assert.deepEqual(JSON.parse(userLine("hi")), { type: "user", message: { role: "user", content: "hi" } });
  const s = {};
  readEvent(JSON.stringify({ type: "system", subtype: "init", model: "claude-opus-5-6", mcp_servers: [{ name: "openskydive", status: "connected" }] }), s);
  assert.deepEqual(readEvent(JSON.stringify({ type: "result", subtype: "success", is_error: false, duration_ms: 3000 }), s).ready, true);
  const bad = {};
  readEvent(JSON.stringify({ type: "system", subtype: "init", mcp_servers: [{ name: "openskydive", status: "failed" }] }), bad);
  assert.match(readEvent(JSON.stringify({ type: "result", subtype: "success", is_error: false }), bad).failed, /did not connect/);
  assert.match(readEvent(JSON.stringify({ type: "result", subtype: "error", is_error: true, result: "Not logged in" }), {}).failed, /Not logged in/);
});

test("claudeReady reads only whether Claude Code is installed and signed in", async () => {
  const exec = (out) => async (_bin, args) => (args[0] === "--version" ? out.version : out.auth);
  assert.deepEqual(await claudeReady({ exec: exec({ version: { error: new Error("ENOENT") } }), env: {} }), { missing: "install" });
  assert.deepEqual(await claudeReady({ exec: exec({ version: { out: "2.1.358 (Claude Code)" }, auth: { out: "{\"loggedIn\":false}" } }), env: {} }), { missing: "login" });
  assert.equal((await claudeReady({ exec: exec({ version: { out: "2.1.358 (Claude Code)" }, auth: { out: "{\"loggedIn\":true}" } }), env: {} })).ok, true);
});

test("the headless Claude Code gets the system proxy as HTTPS_PROXY, loopback direct; an env proxy is left alone", async () => {
  const reg = async () => "    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    192.0.2.8:7890\n";
  const e = await proxyEnv({ env: {}, platform: "win32", exec: reg });
  assert.equal(e.HTTPS_PROXY, "http://192.0.2.8:7890");
  assert.match(e.NO_PROXY, /127\.0\.0\.1/);
  assert.deepEqual(await proxyEnv({ env: { HTTPS_PROXY: "http://192.0.2.9:1" }, platform: "win32", exec: reg }), {});
  assert.deepEqual(await proxyEnv({ env: {}, platform: "win32", exec: async () => "    ProxyEnable    REG_DWORD    0x0\n" }), {});
});

test("MCP from live video: live video goes off and the agent decides", async () => {
  const runs = makeRuns({ decider: "local" });
  fakeClaude(runs);
  runs.channel.bridges.push({ id: 4, client: "claude-code/2.1.358", write() {} });
  const calls = [];
  const set = runs.setDecider.bind(runs);
  let live = true;
  const info = runs.deciderInfo.bind(runs);
  runs.deciderInfo = () => ({ ...info(), realtime: live });
  runs.setDecider = (b) => { calls.push(b); if (b.realtime === false) live = false; return set(b); };
  const r = await runs.start("切到 MCP 模式").closed;
  assert.equal(r.ok, true, r.text);
  assert.equal(calls[0].realtime, false);
  assert.equal(calls[0].decider, "mcp");
});

test("mcp with nothing attached: the stand-in says reconnecting only while Claude Code is really starting again", () => {
  const runs = makeRuns({ decider: "mcp" });
  fakeClaude(runs, { missing: "login" });
  assert.equal(mcpLead(runs, { decider: "auto" }, "x"), "");
  assert.equal(mcpLead(runs, { decider: "mcp" }, "算一下")(), "MCP 智能体 没接上，这次由内置模型完成。");
  runs.claude.child = {}; // a session the service runs, starting again
  assert.equal(mcpLead(runs, { decider: "mcp" }, "算一下")(), "Claude Code 没接上，正在重连；这次由内置模型完成。");
  assert.match(mcpLead(runs, { decider: "mcp" }, "compute")(), /^Claude Code is not connected and is reconnecting/);
});
