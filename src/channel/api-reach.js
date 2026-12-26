// Where Claude Code sends its API calls, and whether this machine reaches that address. The headless launcher asks
// only after Claude Code itself retried its start-up turn several times with no HTTP answer at all (a relay set in
// ANTHROPIC_BASE_URL that no longer exists, a dead network), so a slow but working start is never reported: any HTTP
// answer, even an error status, counts as reachable. Claude Code's login is never read here; only the address.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_API = "https://api.anthropic.com";

// {url, from: "env" | "settings" | "default"}: the environment first, then Claude Code's user settings (its "env").
export function claudeApiBase(env = process.env, read = (f) => readFileSync(f, "utf8")) {
  if (env.ANTHROPIC_BASE_URL) return { url: env.ANTHROPIC_BASE_URL, from: "env" };
  const dir = env.CLAUDE_CONFIG_DIR || join(env.HOME || env.USERPROFILE || homedir(), ".claude");
  try {
    const url = JSON.parse(read(join(dir, "settings.json")))?.env?.ANTHROPIC_BASE_URL;
    if (url) return { url, from: "settings" };
  } catch { /* no settings file */ }
  return { url: DEFAULT_API, from: "default" };
}

// Host name only: never the credentials, port, path or query a relay address may carry.
const bareHost = (s) => s.replace(/^[a-z][\w+.-]*:\/\//i, "").replace(/^[^/?#]*@/, "").split(/[/?#:]/)[0];
export const hostOf = (url) => {
  let h = "";
  try { h = new URL(url).hostname; } catch { /* not a full URL */ }
  return h || bareHost(String(url));
};

// {ok: true, status} on any HTTP answer, else {ok: false, why}: the network error's code or a timeout.
export async function reach(url, { fetchFn = fetch, timeoutMs = 8000 } = {}) {
  try {
    const r = await fetchFn(url, { method: "HEAD", signal: AbortSignal.timeout(timeoutMs) });
    return { ok: true, status: r.status };
  } catch (e) {
    if (e?.name === "TimeoutError") return { ok: false, why: `no answer in ${timeoutMs / 1000} s` };
    return { ok: false, why: String(e?.cause?.code || e?.cause?.message || e?.message || e).slice(0, 120) };
  }
}
