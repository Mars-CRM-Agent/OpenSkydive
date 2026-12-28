// The executors under comparison, imported directly (never through the service on port 18790),
// and a timing wrapper that records every operation a task sends.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { helperExecutable } from "../../src/platform/darwin.js";

const ROOT = new URL("../../src/executor/", import.meta.url);
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

// Resolve native executor options from env. When OPENSKYDIVE_NATIVE_APP points at a specific helper
// bundle (e.g. a worktree build) without an explicit socket, allocate a dedicated temporary socket
// directory so the benchmark never connects to or disturbs /Applications/OpenSkydive.app's helper.
export function nativeBackendConfig(env = process.env, { pid = process.pid, now = Date.now(), tmp = tmpdir() } = {}) {
  const nativeApp = env.OPENSKYDIVE_NATIVE_APP || undefined;
  const explicitSocket = env.OPENSKYDIVE_NATIVE_SOCKET || undefined;
  if (nativeApp && !explicitSocket) {
    // Keep Unix socket path well under macOS's 104-byte sun_path limit; darwin.js puts native.lock in dirname(socket).
    const base = tmp.length <= 50 ? tmp : "/tmp";
    const dir = join(base, `osd-bench-${pid}-${now}`);
    return { nativeApp, socket: join(dir, "native.sock"), isolatedDir: dir, isolated: true };
  }
  return { ...(nativeApp && { nativeApp }), ...(explicitSocket && { socket: explicitSocket }), isolated: false };
}

function defaultProcessPath(pid) {
  try { return execFileSync("ps", ["-o", "comm=", "-p", String(pid)], { timeout: 3000 }).toString().trim() || null; } catch { return null; }
}

function defaultAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

// Wrap a NativeExecutor running an isolated helper so connect() verifies the running binary and
// close() (or a signal) stops that temporary helper and removes its socket directory.
export function attachIsolatedHelper(x, { nativeApp, socket, isolatedDir, isolated }, log = () => {}, deps = {}) {
  if (!isolated) return x;
  const dir = isolatedDir ?? dirname(socket);
  const killPid = deps.killPid ?? ((pid) => process.kill(pid, "SIGTERM"));
  const alive = deps.alive ?? defaultAlive;
  const processPath = deps.processPath ?? defaultProcessPath;
  const resolveReal = deps.realpath ?? ((p) => { try { return realpathSync(p); } catch { return p; } });
  const removeDir = deps.removeDir ?? ((p) => rmSync(p, { recursive: true, force: true }));
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let helperPid = null;
  let cleaned = false;

  const stopHelper = async () => {
    if (cleaned) return;
    cleaned = true;
    for (const sig of SIGNALS) process.off(sig, onSignal);
    if (helperPid) {
      try { killPid(helperPid); } catch { /* already gone */ }
      for (let i = 0; i < 20 && alive(helperPid); i++) await sleep(100);
    }
    try { removeDir(dir); } catch { /* gone */ }
  };

  const onSignal = (sig) => {
    if (!cleaned) {
      cleaned = true;
      if (helperPid) try { killPid(helperPid); } catch { /* gone */ }
      try { removeDir(dir); } catch { /* gone */ }
    }
    process.kill(process.pid, sig);
  };
  if (deps.signals !== false) for (const sig of SIGNALS) process.once(sig, onSignal);

  const origClose = x.close.bind(x);
  x.connect = async () => {
    const h = await x.client.call("health", {}, { timeoutMs: 15000 });
    helperPid = Number.isInteger(h?.pid) && h.pid > 0 ? h.pid : null;
    const actual = helperPid ? processPath(helperPid) : null;
    const want = resolveReal(helperExecutable(nativeApp));
    if (actual && resolveReal(actual) !== want) {
      await stopHelper();
      throw new Error(`native helper mismatch: expected ${want}, got ${actual} (pid ${helperPid})`);
    }
    log(`native: isolated helper pid=${helperPid ?? "?"} ax=${h?.accessibility} screen=${h?.screenRecording} bin=${actual ?? want}`);
  };
  x.close = async () => {
    try { await origClose(); } finally { await stopHelper(); }
  };
  return x;
}

export const BACKENDS = {
  chatgpt: async (log) => {
    const { OpenSkydiveExecutor } = await import(new URL("openskydive.js", ROOT));
    return new OpenSkydiveExecutor({}, log);
  },
  native: async (log) => {
    const path = new URL("native.js", ROOT);
    try { await access(path); } catch { throw new Error("src/executor/native.js does not exist yet (NAT·接入)"); }
    const cfg = nativeBackendConfig();
    if (cfg.nativeApp && !existsSync(cfg.nativeApp)) {
      throw new Error(`OPENSKYDIVE_NATIVE_APP not found: ${cfg.nativeApp}`);
    }
    if (cfg.isolatedDir) mkdirSync(cfg.isolatedDir, { recursive: true, mode: 0o700 });
    const { NativeExecutor } = await import(path);
    const x = new NativeExecutor(cfg, log);
    return attachIsolatedHelper(x, cfg, log);
  },
  // A third-party tool for comparison (bench/compare/agent-desktop.js).
  "agent-desktop": async () => {
    const { AgentDesktopExecutor } = await import("./agent-desktop.js");
    return new AgentDesktopExecutor();
  },
};

const OPS = ["ax", "frame", "hash", "click", "type", "key", "drag", "scroll"];

// Proxy over an executor: each op in OPS is timed into `ops` as { op, ms, error? }.
export function timed(x) {
  const ops = [];
  const fns = {};
  for (const op of OPS) {
    fns[op] = async (...args) => {
      const t0 = performance.now();
      try {
        const r = await x[op](...args);
        ops.push({ op, ms: Math.round(performance.now() - t0) });
        return r;
      } catch (e) {
        ops.push({ op, ms: Math.round(performance.now() - t0), error: String(e.message).slice(0, 200) });
        throw e;
      }
    };
  }
  // The native backend's raw op(name, args) returns the helper's whole reply; a task calls it to
  // see reply fields such as focusTaken and focusMs, which the typed methods drop.
  if (typeof x.op === "function") {
    fns.op = async (name, args, ...rest) => {
      const t0 = performance.now();
      try {
        const r = await x.op(name, args, ...rest);
        ops.push({ op: name, ms: Math.round(performance.now() - t0),
          ...(r?.focusTaken !== undefined && { focusTaken: r.focusTaken, focusMs: r.focusMs }) });
        return r;
      } catch (e) {
        ops.push({ op: name, ms: Math.round(performance.now() - t0), error: String(e.message).slice(0, 200) });
        throw e;
      }
    };
  }
  // Other members pass through bound to the executor, so its own state is never shadowed.
  const wrapped = new Proxy(x, { get: (t, p) => fns[p] ?? (typeof t[p] === "function" ? t[p].bind(t) : t[p]) });
  return { x: wrapped, ops };
}

// Element index of the first AX line that matches re (the executor's own text, as a planner sees it).
export function axIndex(text, re) {
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m && re.test(m[2])) return Number(m[1]);
  }
  return null;
}
