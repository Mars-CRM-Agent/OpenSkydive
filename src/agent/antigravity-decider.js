// The Antigravity decider the service starts itself (founder 2026-12-26: "windows不允许用 Claude，直接用 antigravity"):
// the same path as Claude Code (agent-decider.js). It starts `openskydive antigravity --headless`
// (src/channel/antigravity-headless.js): agy's own print mode with stream-json input, on the user's own agy login, which
// is never read or copied. agy has no command that says whether it is signed in, so only the install is checked first;
// the launcher's start-up turn tells the rest, and a failed one is reported with its reason (agent-decider.js line()).
import { agyBin } from "../channel/antigravity.js";
import { AgentDecider } from "./agent-decider.js";
import { run } from "./claude-decider.js";

export const isAntigravity = (b) => /antigravity|\bagy\b/i.test(b?.client ?? "");

// Whether agy is installed: {ok, version} or {missing: "install"}.
export async function agyReady({ exec = run, env = process.env } = {}) {
  const v = await exec(agyBin(env), ["--version"]);
  return v.error ? { missing: "install" } : { ok: true, version: v.out.trim().split(/\s/)[0] };
}

export class AntigravityDecider extends AgentDecider {
  constructor({ ready = agyReady, ...opts } = {}) {
    super({ name: "Antigravity", tag: "antigravity", isBridge: isAntigravity, launch: ["antigravity", "--headless"], ready, ...opts });
  }
}
