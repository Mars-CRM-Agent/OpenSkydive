// The Claude Code decider the service starts itself (founder 2026-12-25: "完全通过 OpenSkydive 去操作"): when
// the user asks for Claude Code, by voice, typed words or the Agent menu's "MCP agent only", the service checks that
// Claude Code is installed and signed in, starts `openskydive claude --headless` (src/channel/claude-headless.js) in
// the background and waits until that session attaches to the channel. No terminal and no development-channel
// prompt: it is Claude Code's own print mode on the user's own login, which is never read or copied here (only
// `claude auth status` says whether one exists). The launcher is this process's child: it stops when the service does
// (its stdin closes), and the service starts it again when it dies. agent.claudeAuto in config.json remembers that
// the user wants it, so the next service start brings it back.
import { spawn, execFile } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeBin } from "../channel/claude-headless.js";

const BIN = resolve(fileURLToPath(new URL("../../bin/openskydive.js", import.meta.url)));
export const ATTACH_MS = 120_000;
const RESUME_MS = 30000; // a new session: start-up turn plus attach, about 4 s; more on a cold start
export const isClaude = (b) => /claude/i.test(b?.client ?? "");

const run = (bin, args, ms = 15_000) => new Promise((ok) => {
  execFile(bin, args, { timeout: ms, windowsHide: true, shell: /\.cmd$/i.test(bin) }, (e, out) => ok(e ? { error: e } : { out: String(out) }));
});

// Whether Claude Code can decide here: {ok} or {missing: "install" | "login"}.
export async function claudeReady({ exec = run, env = process.env } = {}) {
  const bin = claudeBin(env);
  const v = await exec(bin, ["--version"]);
  if (v.error) return { missing: "install" };
  const a = await exec(bin, ["auth", "status", "--json"]);
  let loggedIn = false;
  try { loggedIn = JSON.parse(a.out ?? "{}").loggedIn === true; } catch { /* an older Claude Code: let the start-up turn tell */ loggedIn = !a.error; }
  return loggedIn ? { ok: true, version: v.out.trim().split(/\s/)[0] } : { missing: "login" };
}

export class ClaudeDecider {
  constructor({ channel, port = 18790, log = () => {}, spawnFn = spawn, ready = claudeReady, env = process.env } = {}) {
    Object.assign(this, { channel, port, log, spawnFn, ready, env });
    this.child = null;
    this.wanted = false;
    this.delay = 2000;
    this.starting = null;
  }

  attached() { return this.channel.bridges.find(isClaude) ?? null; }
  running() { return !!this.child; }

  // The attached Claude Code bridge: {bridge} once attached, else {missing} or {error}. Starts the session if needed.
  ensure({ wait = ATTACH_MS } = {}) {
    const b = this.attached();
    if (b) return Promise.resolve({ bridge: b });
    this.starting ??= this.connect(wait).finally(() => { this.starting = null; });
    return this.starting;
  }

  async connect(wait) {
    if (!this.child) {
      const r = await this.ready({ env: this.env });
      if (!r.ok) return r;
      this.wanted = true;
      this.start();
    }
    const b = await this.channel.waitFor(isClaude, wait);
    return b ? { bridge: b } : { error: "Claude Code started but did not connect in time" };
  }

  start() {
    if (this.child) return;
    const child = this.spawnFn(process.execPath, [BIN, "claude", "--headless"], {
      env: { ...this.env, OPENSKYDIVE_PORT: String(this.port) }, stdio: ["pipe", "ignore", "pipe"], windowsHide: true,
    });
    this.child = child;
    const t0 = Date.now();
    child.stderr?.setEncoding?.("utf8");
    child.stderr?.on?.("data", (d) => String(d).trim().split("\n").forEach((l) => this.log(`claude decider: ${l.replace(/^openskydive claude: /, "").slice(0, 300)}`)));
    child.on("error", (e) => this.log(`claude decider: ${e.message}`));
    child.on("exit", (code) => {
      if (this.child === child) this.child = null;
      if (!this.wanted) return;
      this.delay = Date.now() - t0 > 60_000 ? 2000 : Math.min(this.delay * 2, 60_000);
      this.log(`claude decider exited (${code}); starting it again in ${this.delay / 1000} s`);
      setTimeout(() => { if (this.wanted) this.start(); }, this.delay).unref?.();
    });
    this.log("claude decider: started in the background");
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
    this.log?.(`claude decider: task ${run.id} sent again to the new session`);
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
