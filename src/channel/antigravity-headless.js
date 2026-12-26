// `openskydive antigravity --headless`: Antigravity as the command bar's decider with no terminal, started by the
// service when the user asks for it (src/agent/antigravity-decider.js). The same agy session as `openskydive
// antigravity` (antigravity.js: the openskydive-decider agent, its MCP server, stream-json both ways), with what the
// service needs from a child it starts:
//   - a start-up turn first; the session attaches to the channel only once agy answered it, so an attached bridge is
//     a working decider, and a failed start-up is printed as "start-up failed: <agy's error>" for the service to report
//   - it exits when its stdin closes (the service that started it quit) and stops agy with it
//   - repeated failures back off up to a minute; a session that got ready is followed by a new one in 2 s
// agy's login is its own (Credential Manager, or its file store in an SSH session): never read or copied here.
import { execFileSync } from "node:child_process";
import { agyArgs, agyBin, registerMcp, session, setting, SERVER, writeAgent } from "./antigravity.js";

export const WARMUP = "OpenSkydive start-up check: answer only the word ready and call no tool. Command-bar tasks follow as <channel> messages.";

export async function launchAgyHeadless(extra = [], { env = process.env, log = (m) => process.stderr.write(`openskydive antigravity: ${m}\n`) } = {}) {
  const agy = agyBin(env);
  const port = env.OPENSKYDIVE_PORT || 18790;
  writeAgent();
  try { log(`agy MCP server ${SERVER}: ${registerMcp(agy, { env })}`); } catch (e) { log(`start-up failed: agy mcp add: ${e.message}`); return 1; }
  const args = agyArgs(extra, { model: setting(env, "OPENSKYDIVE_AGY_MODEL", "antigravityModel"), effort: setting(env, "OPENSKYDIVE_AGY_EFFORT", "antigravityEffort", "low") });
  const base = `http://127.0.0.1:${port}`;
  const headers = env.OPENSKYDIVE_TOKEN ? { authorization: `Bearer ${env.OPENSKYDIVE_TOKEN}` } : {};
  let version = "?";
  try { version = execFileSync(agy, ["--version"], { windowsHide: true }).toString().trim(); } catch { /* the start-up turn tells */ }
  let current = null;
  // The service that started this launcher holds its stdin: when that closes, stop.
  process.stdin.on("end", () => { log("service gone; stopping"); current?.kill?.(); process.exit(0); });
  process.stdin.resume();
  let delay = 2000;
  for (;;) {
    const t0 = Date.now();
    let state = {};
    const code = await session({ agy, args, base, headers, log, version, port, warmup: WARMUP, track: (c, s) => { current = c; state = s; } });
    delay = state.ready || Date.now() - t0 > 60_000 ? 2000 : Math.min(delay * 2, 60_000);
    log(`agy exited (${code}); starting a new session in ${delay / 1000} s`);
    await new Promise((ok) => setTimeout(ok, delay));
  }
}
