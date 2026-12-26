// The Claude Code decider the service starts itself (founder 2026-12-25: "完全通过 OpenSkydive 去操作"): when
// the user asks for Claude Code, by voice, typed words or the Agent menu's "MCP agent only", the service checks that
// Claude Code is installed and signed in, starts `openskydive claude --headless` (src/channel/claude-headless.js) in
// the background and waits until that session attaches to the channel (agent-decider.js). No terminal and no
// development-channel prompt: it is Claude Code's own print mode on the user's own login, which is never read or
// copied here (only `claude auth status` says whether one exists). agent.autoAgent "claude" (or the older
// agent.claudeAuto) in config.json remembers that the user wants it, so the next service start brings it back.
import { execFile } from "node:child_process";
import { claudeBin } from "../channel/claude-headless.js";
import { AgentDecider } from "./agent-decider.js";

export { ATTACH_MS } from "./agent-decider.js";
export const isClaude = (b) => /claude/i.test(b?.client ?? "");

export const run = (bin, args, ms = 15_000) => new Promise((ok) => {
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

export class ClaudeDecider extends AgentDecider {
  constructor({ ready = claudeReady, ...opts } = {}) {
    super({ name: "Claude Code", tag: "claude", isBridge: isClaude, launch: ["claude", "--headless"], ready, ...opts });
  }
}
