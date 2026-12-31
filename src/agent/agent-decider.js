// An MCP agent the service starts itself as the command bar's decider (founder 2026-12-25: "完全通过 OpenSkydive 去操作";
// 2026-12-26: Antigravity on Windows the same way). When the user asks for the agent, by voice, typed words or the
// Agent menu's "MCP agent only", the service checks that it is installed (and signed in, when the agent can say so),
// starts its headless launcher (`openskydive claude --headless`, `openskydive antigravity --headless`) in the
// background and waits until that session attaches to the channel. A launcher attaches only after a start-up turn
// answered, so an attached bridge is a working decider. No terminal, no prompt of the agent's is bypassed, and its
// login is never read or copied. The launcher is this process's child: it stops when the service does (its stdin
// closes), and the service starts it again when it dies. A start-up that fails before attaching ends the wait at
// once with the launcher's reason, so the user hears why instead of waiting out the attach timeout.
// A failed start is then held back from callers that only read the status (ensure({ auto: true })): every status read
// asks for the agent, and without the hold an exhausted usage limit started a new session every few seconds for hours.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = resolve(fileURLToPath(new URL("../../bin/openskydive.js", import.meta.url)));
export const ATTACH_MS = 120_000;
const RESUME_MS = 30000; // a new session: start-up turn plus attach, about 4 s; more on a cold start
export const HOLD_MS = 60_000; // after a failed start; doubles per failure in a row, up to HOLD_MAX_MS
export const HOLD_MAX_MS = 15 * 60_000;
// A usage-limit or login failure will not clear in 15 min: hold automatic status-read retries for 6 h
// (explicit user requests without auto still start at once).
export const LIMIT_HOLD_MS = 6 * 60 * 60_000;
// Words of a failed start-up that mean the agent is not signed in.
const LOGIN = /not (signed|logged) in|sign in|log ?in|authenticat|unauthori[sz]ed|credential|oauth|\b401\b/i;
// Words of a failed start-up that mean the account hit a usage or quota limit.
const LIMIT = /hit your (?:weekly |daily |5-hour |monthly )?limit|usage limit|out of usage credits|quota exceeded/i;

export class AgentDecider {
  // name: what the user calls it; isBridge(b): its bridge; ready(): {ok} or {missing}; launch: the openskydive args.
  constructor({ name, isBridge, launch, channel, port = 18790, log = () => {}, spawnFn = spawn, ready, env = process.env, tag = name.toLowerCase(), now = Date.now }) {
    Object.assign(this, { name, isBridge, launch, channel, port, log, spawnFn, ready, env, tag, now });
    this.held = null; // the latest failed start: {result, ms, until}
    this.child = null;
    this.wanted = false;
    this.delay = 2000;
    this.starting = null;
    this.failed = null; // the latest start-up failure before attaching: {why, at}
  }

  attached() { return this.channel.bridges.find(this.isBridge) ?? null; }
  running() { return !!this.child; }

  // The attached bridge: {bridge} once attached, else {missing} or {error}. Starts the session if needed.
  // auto: nobody asked just now, so a start that failed lately is not tried again yet.
  ensure({ wait = ATTACH_MS, auto = false } = {}) {
    const b = this.attached();
    if (b) { this.held = null; return Promise.resolve({ bridge: b }); }
    if (auto && !this.starting && this.now() < this.held?.until) return Promise.resolve(this.held.result);
    this.starting ??= this.connect(wait).then((r) => this.settle(r)).finally(() => { this.starting = null; });
    return this.starting;
  }

  settle(r) {
    if (r.bridge) { this.held = null; return r; }
    const persistent = r.missing === "login" || LIMIT.test(r.error ?? "");
    const ms = persistent ? LIMIT_HOLD_MS : (this.held ? Math.min(this.held.ms * 2, HOLD_MAX_MS) : HOLD_MS);
    this.held = { result: r, ms, until: this.now() + ms };
    this.log(`${this.tag} decider: not started again by itself for ${ms / 1000} s`);
    return r;
  }

  // What a start-up failure means to the caller.
  outcome(why) {
    const net = /^unreachable: (\S+) \((\w+)\)/.exec(why);
    if (net) return { missing: "network", host: net[1], relay: net[2] !== "default", error: why };
    return LOGIN.test(why) ? { missing: "login", error: why } : { error: why };
  }

  async connect(wait) {
    if (!this.child) {
      const r = await this.ready({ env: this.env });
      if (!r.ok) return r;
      this.wanted = true;
      this.start();
    }
    const t0 = Date.now();
    let stop;
    const failed = new Promise((ok) => { this.onFail = ok; stop = () => ok(null); });
    const b = await Promise.race([this.channel.waitFor(this.isBridge, wait), failed]);
    stop();
    this.onFail = null;
    if (b?.why) {
      this.log(`${this.tag} decider: start-up failed after ${Date.now() - t0} ms: ${b.why}`);
      // A failed start-up does not mend itself by trying again (a login, a dead relay): the launcher stops, so it
      // neither retries every minute nor asks for a sign-in again; the next request starts it anew.
      this.stop();
      return this.outcome(b.why);
    }
    return b ? { bridge: b } : { error: `${this.name} started but did not connect in time` };
  }

  start() {
    if (this.child) return;
    const child = this.spawnFn(process.execPath, [BIN, ...this.launch], {
      env: { ...this.env, OPENSKYDIVE_PORT: String(this.port) }, stdio: ["pipe", "ignore", "pipe"], windowsHide: true,
    });
    this.child = child;
    const t0 = Date.now();
    child.stderr?.setEncoding?.("utf8");
    child.stderr?.on?.("data", (d) => String(d).trim().split("\n").forEach((l) => this.line(l)));
    child.on("error", (e) => this.log(`${this.tag} decider: ${e.message}`));
    child.on("exit", (code) => {
      if (this.child === child) this.child = null;
      if (!this.wanted) return;
      this.delay = Date.now() - t0 > 60_000 ? 2000 : Math.min(this.delay * 2, 60_000);
      this.log(`${this.tag} decider exited (${code}); starting it again in ${this.delay / 1000} s`);
      setTimeout(() => { if (this.wanted) this.start(); }, this.delay).unref?.();
    });
    this.log(`${this.tag} decider: started in the background`);
  }

  // One stderr line of the launcher: logged; "start-up failed: <why>" ends a wait for the bridge.
  line(l) {
    const text = l.replace(/^openskydive [a-z]+: /, "").slice(0, 300);
    this.log(`${this.tag} decider: ${text}`);
    const m = /start-up failed: (.*)$/.exec(text) ?? /not ready after .*$/.exec(text);
    if (!m) return;
    this.failed = { why: m[1] ?? m[0], at: Date.now() };
    if (this.onFail) this.onFail(this.failed);
    // Nobody waits (a session that ran before is starting again): the launcher would retry every minute for good.
    else if (this.wanted) { this.stop(); this.settle(this.outcome(this.failed.why)); }
  }

  // Stop the session, wait for its bridge to leave, and start a new one (a new model from config.json).
  async restart({ wait = ATTACH_MS } = {}) {
    const old = this.attached();
    this.stop();
    for (let i = 0; old && i < 50 && this.channel.bridges.includes(old); i++) await new Promise((ok) => setTimeout(ok, 100));
    return this.ensure({ wait });
  }

  // The session it runs died during a task: a new one starts in seconds with no memory of it, so the task is
  // sent again, whole (fresh), once it attaches. False when nothing came back in time.
  async resume(run) {
    if (!this.running()) return false;
    const b = await this.channel.waitAttach(RESUME_MS);
    if (!b || run.result) return !!b;
    this.log?.(`${this.tag} decider: task ${run.id} sent again to the new session`);
    if (!this.channel.sendTask(run, true)) return false;
    run.arm?.();
    return true;
  }

  stop() {
    this.wanted = false;
    const c = this.child;
    this.child = null;
    try { c?.stdin?.end?.(); } catch { /* gone */ }
    try { c?.kill?.(); } catch { /* gone */ }
  }
}

// Which agent the service brings back on its next start: agent.antigravityAuto or agent.claudeAuto in config.json (the
// last one the user asked for; asking for one clears the other).
export const autoAgentOf = (s = {}) => (s.antigravityAuto ? "antigravity" : s.claudeAuto ? "claude" : null);
export const autoPatch = (key) => ({ claudeAuto: key === "claude", antigravityAuto: key === "antigravity" });

// The decider the service runs or should run: the one running or starting, else the one the user last asked for, else
// Claude Code. runs: RunManager with .claude and .antigravity (http.js).
export function serviceDecider(runs) {
  const all = [runs?.claude, runs?.antigravity].filter(Boolean);
  const s = runs?.rt?.cfg?.agent ?? {};
  return all.find((d) => d.running() || d.starting) ?? (autoAgentOf(s) === "antigravity" ? runs.antigravity : null) ?? runs?.claude ?? all[0] ?? null;
}
