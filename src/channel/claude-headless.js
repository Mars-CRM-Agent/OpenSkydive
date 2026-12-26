// `openskydive claude --headless`: Claude Code as the command bar's decider with no terminal and no
// development-channel prompt. The service starts it in the background when the user asks for Claude
// Code (src/agent/claude-decider.js). It is Claude Code's own print mode with stream-json input, so
// it runs on the user's own signed-in Claude Code and never reads or copies its login:
//   launcher -> claude   `claude -p --input-format stream-json --output-format stream-json`, one
//                        NDJSON user message per task or correction (the <channel ...> text a channel
//                        session gets, standby.js channelTag), as the Antigravity launcher does
//   claude -> service    observe, act, reply and the other tools through the `openskydive` MCP server
//                        (the channel bridge in tools-only mode), allowed with --allowedTools
//   service -> launcher  GET /channel/attach (SSE), opened only after a start-up turn proved that
//                        Claude Code is signed in and sees the tools, so an attached bridge is a
//                        working decider
// The launcher exits when its stdin closes (the service that started it quit) and stops claude
// with it; when claude exits, it starts a new session (a new bridge id, so the service sends the
// thread's memory again).
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { channelTag } from "../agent/standby.js";
import { applyProxy, resolveProxy, redactUrl } from "../net/proxy.js";
import { claudeApiBase, hostOf, reach } from "./api-reach.js";
import { ALLOWED, SERVER, configuredClaudeEffort, configuredClaudeModel, configuredFull, extractFlag, sessionDir, slimArgs } from "./launch.js";

const BIN = resolve(fileURLToPath(new URL("../../bin/openskydive.js", import.meta.url)));
export const WARMUP = "OpenSkydive start-up check: answer only the word ready and call no tool. Command-bar tasks follow as <channel> messages.";
export const READY_MS = 90_000;
// Start-up retries with no HTTP answer at all before the launcher checks the API address itself (about 13 s in).
export const NO_ANSWER_RETRIES = 3;
// Where a relay address came from, for the log only: the spoken message names just the host.
const SOURCE = { env: "; address from ANTHROPIC_BASE_URL", settings: "; address from ANTHROPIC_BASE_URL in Claude Code settings.json" };

// claude itself: CLAUDE_BIN, else the usual install places (an app-started service has a short PATH), else `claude`.
export function claudeBin(env = process.env, exists = existsSync) {
  if (env.CLAUDE_BIN) return env.CLAUDE_BIN;
  const home = env.HOME || env.USERPROFILE || homedir();
  const win = process.platform === "win32";
  const places = win
    ? [join(home, ".local", "bin", "claude.exe"), env.APPDATA && join(env.APPDATA, "npm", "claude.cmd")]
    : [join(home, ".local", "bin", "claude"), join(home, ".claude", "local", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
  return places.find((p) => p && exists(p)) ?? "claude";
}

// Writes <dir>/headless-mcp.json: the tools-only bridge (the launcher holds the channel stream).
export function writeHeadlessConfig(dir = sessionDir(), port = process.env.OPENSKYDIVE_PORT || 18790) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "headless-mcp.json");
  writeFileSync(file, JSON.stringify({ mcpServers: { [SERVER]: { command: process.execPath, args: [BIN, "channel", "--tools-only"], env: { OPENSKYDIVE_PORT: String(port) } } } }, null, 1));
  return file;
}

export function headlessArgs(config, extra = [], { model = "", effort = "low", full = false } = {}) {
  const m = model && !extractFlag(extra, "model") ? ["--model", model] : [];
  if (effort && effort !== "default" && !extractFlag(extra, "effort")) m.push("--effort", effort);
  return ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--mcp-config", config, "--strict-mcp-config", "--allowedTools", ALLOWED.join(","), ...(full ? [] : slimArgs(extra)), ...m, ...extra];
}

export const userLine = (text) => `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;
export const turnText = (msg) => channelTag(msg.type === "steer" ? { ...msg, text: `Correction for the task in progress:\n${msg.text}` } : msg);

// One stream-json line of claude: {ready} once the start-up turn succeeded with the tools connected,
// {failed: why} when it did not, else a log line or nothing.
export function readEvent(line, state) {
  let e;
  try { e = JSON.parse(line); } catch { return {}; }
  if (e.type === "system" && e.subtype === "init") {
    state.model = e.model ?? state.model;
    const s = (e.mcp_servers ?? []).find((x) => x.name === SERVER);
    state.tools = s?.status === "connected";
    return { log: `claude session ${e.session_id ?? "?"} (${e.model ?? "?"}), ${SERVER} ${s?.status ?? "missing"}` };
  }
  if (e.type === "system" && e.subtype === "api_retry") return { retry: { attempt: e.attempt, status: e.error_status ?? null } };
  if (e.type !== "result") return {};
  const why = e.is_error ? String(e.result ?? e.subtype ?? "error").slice(0, 300) : "";
  if (!state.ready) {
    if (why) return { failed: why };
    if (!state.tools) return { failed: `the ${SERVER} tools did not connect` };
    state.ready = true;
    return { ready: true, log: `claude ready in ${e.duration_ms ?? "?"} ms` };
  }
  return { log: `claude turn ${e.subtype}${e.duration_ms ? ` ${e.duration_ms} ms` : ""}${why ? `: ${why}` : ""}` };
}

// One claude session: start-up turn, then the channel stream. Resolves with claude's exit code.
// A start-up turn that keeps retrying with no HTTP answer: after NO_ANSWER_RETRIES the API address is checked once;
// when this machine cannot reach it either, the start-up fails with that address and reason ("unreachable: ...").
// Any HTTP answer, or a reachable address, leaves the turn to finish or to time out as before.
export function retryWatch(state, { api, log, kill, check = reach }) {
  return ({ status }) => {
    if (state.ready || state.checking) return;
    state.noAnswer = status == null ? (state.noAnswer ?? 0) + 1 : 0;
    if (state.noAnswer < NO_ANSWER_RETRIES || !api) return;
    state.checking = true;
    return check(api.url).then((p) => {
      if (p.ok || state.ready) { state.checking = false; state.noAnswer = 0; log(`claude API ${hostOf(api.url)} answers (${p.status ?? "ready"}); still waiting`); return; }
      log(`claude start-up failed: unreachable: ${hostOf(api.url)} (${api.from}): ${p.why}${SOURCE[api.from] ?? ""}`);
      kill();
    });
  };
}

export async function session({ bin, args, base, headers, log, version, port, cwd, env = {}, api = null, track = () => {} }) {
  const state0 = {};
  const bridge = randomUUID();
  const ctl = new AbortController();
  const child = spawn(bin, args, { cwd, env: { ...process.env, ...env, OPENSKYDIVE_PORT: String(port) }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: /\.cmd$/i.test(bin) });
  track(child, state0);
  const exited = new Promise((ok) => child.once("exit", (code) => { ctl.abort(); ok(code ?? 0); }));
  child.once("error", (e) => { log(`claude: ${e.message}`); ctl.abort(); });
  const state = state0;
  let ready;
  const isReady = new Promise((ok) => { ready = ok; });
  const onRetry = retryWatch(state, { api, log, kill: () => child.kill() });
  let buf = "";
  child.stdout.setEncoding("utf8").on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const r = readEvent(buf.slice(0, i), state);
      buf = buf.slice(i + 1);
      if (r.log) log(r.log);
      if (r.retry) onRetry(r.retry);
      if (r.failed) { state.failed = true; log(`claude start-up failed: ${r.failed}`); child.kill(); }
      if (r.ready) ready(true);
    }
  });
  child.stderr.setEncoding("utf8").on("data", (d) => { state.lastErr = d.trim().split("\n").pop().slice(0, 200) || state.lastErr; log(`claude stderr: ${d.trim().slice(0, 300)}`); });
  child.stdin.on("error", () => {});
  child.stdin.write(userLine(WARMUP));
  const timer = setTimeout(() => { if (!state.ready) { state.timedOut = true; log(`claude not ready after ${READY_MS / 1000} s`); child.kill(); } }, READY_MS);
  const ok = await Promise.race([isReady, exited.then(() => false)]);
  clearTimeout(timer);
  if (!ok) {
    const code = await exited; // claude ended before answering, with no reason of its own yet: its last words are it
    if (!state.failed && !state.timedOut && !state.checking) log(`claude start-up failed: claude exited (${code}) before answering${state.lastErr ? `: ${state.lastErr}` : ""}`);
    return code;
  }
  const model = state.model ?? extractFlag(args, "model");
  const q = `client=${encodeURIComponent(`claude-code/${version}`)}&bridge=${bridge}${model ? `&model=${encodeURIComponent(model)}` : ""}`;
  while (!ctl.signal.aborted) {
    try {
      const r = await fetch(`${base}/channel/attach?${q}`, { headers: { ...headers, accept: "text/event-stream" }, signal: ctl.signal });
      if (r.ok) {
        log(`attached (bridge ${bridge.slice(0, 8)})`);
        let sse = "";
        for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
          sse += chunk;
          let i;
          while ((i = sse.indexOf("\n\n")) >= 0) {
            const data = sse.slice(0, i).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
            sse = sse.slice(i + 2);
            if (!data) continue;
            const msg = JSON.parse(data);
            log(`-> claude ${msg.type} ${msg.run_id}`);
            child.stdin.write(userLine(turnText(msg)));
          }
        }
      }
    } catch (e) { if (!ctl.signal.aborted) log(`channel: ${e.message}`); }
    if (!ctl.signal.aborted) await new Promise((ok) => setTimeout(ok, 500));
  }
  return exited;
}

// Claude Code reads HTTPS_PROXY but not the system proxy (Windows Internet Settings, macOS network settings):
// without it, behind a system-only proxy every start-up turn retried for minutes (ROG, 2026-12-25). The route the
// service itself takes (src/net/proxy.js) is handed over, with loopback left direct for the openskydive tools.
export async function proxyEnv(opts = {}) {
  try {
    const r = await resolveProxy(opts);
    return r.url && r.source !== "env" ? { HTTPS_PROXY: r.url, HTTP_PROXY: r.url, NO_PROXY: r.no_proxy } : {};
  } catch { return {}; }
}

export async function launchHeadless(extra = [], { env = process.env, log = (m) => process.stderr.write(`openskydive claude: ${m}\n`) } = {}) {
  const port = env.OPENSKYDIVE_PORT || 18790;
  const dir = sessionDir();
  const bin = claudeBin(env);
  const args = headlessArgs(writeHeadlessConfig(dir, port), extra, { model: configuredClaudeModel(env), effort: configuredClaudeEffort(env), full: configuredFull(env) });
  const childEnv = await proxyEnv({ env });
  await applyProxy({ env }).catch(() => {}); // the address check below takes the route claude gets
  const api = claudeApiBase(env);
  if (childEnv.HTTPS_PROXY) log(`claude goes through the proxy ${redactUrl(childEnv.HTTPS_PROXY)}`);
  const base = `http://127.0.0.1:${port}`;
  const headers = env.OPENSKYDIVE_TOKEN ? { authorization: `Bearer ${env.OPENSKYDIVE_TOKEN}` } : {};
  let version = "?";
  try { version = execFileSync(bin, ["--version"], { windowsHide: true }).toString().trim().split(/\s/)[0]; } catch { /* still try to run it */ }
  let current = null;
  // The service that started this launcher holds its stdin: when that closes, stop.
  process.stdin.on("end", () => { log("service gone; stopping"); current?.kill?.(); process.exit(0); });
  process.stdin.resume();
  let delay = 2000;
  for (;;) {
    const t0 = Date.now();
    let state = {};
    const code = await session({ bin, args, base, headers, log, version, port, cwd: dir, env: childEnv, api, track: (c, s) => { current = c; state = s; } });
    // A session that got ready worked: the next one starts soon. Repeated failures back off up to a minute.
    delay = state.ready || Date.now() - t0 > 60_000 ? 2000 : Math.min(delay * 2, 60_000);
    log(`claude exited (${code}); starting a new session in ${delay / 1000} s`);
    await new Promise((ok) => setTimeout(ok, delay));
  }
}
