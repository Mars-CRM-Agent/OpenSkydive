// runtime.json (docs/clients/discovery.md): where a running OpenSkydive service can be reached, for other apps on
// the same machine and user. Written atomically once the service listens, removed on a clean exit, readable by the
// user alone (0600 on macOS, a user-only ACL on Windows). It holds no token or secret: a reader confirms it with
// GET /health (same pid and started time) before trusting it.
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const RUNTIME_SCHEMA = 1;
export const RUNTIME_FILE = "runtime.json";

export const runtimePath = (stateDir) => join(stateDir, RUNTIME_FILE);

/** The record: schema, where to reach the service, which process and app it is. */
export function runtimeRecord({ port, host = "127.0.0.1", pid = process.pid, started, serviceVersion, env = process.env }) {
  const base = `http://${host}:${port}`;
  return {
    schema: RUNTIME_SCHEMA,
    port,
    pid,
    app_version: env.OPENSKYDIVE_APP_VERSION || serviceVersion,
    service_version: serviceVersion,
    app_path: env.OPENSKYDIVE_APP_PATH || null,
    started,
    health_url: `${base}/health`,
    mcp_url: `${base}/mcp`,
  };
}

export function readRuntime(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

/** Grants the current user alone full control of `file` (Windows): no inherited entries, one grant by SID. */
export function restrictToUser(file, { exec = execFileSync, sid = currentSid } = {}) {
  exec("icacls", [file, "/inheritance:r", "/grant:r", `*${sid({ exec })}:F`], { stdio: "ignore", windowsHide: true });
}

// The SID, not DOMAIN\name: on a workgroup PC USERDOMAIN can read WORKGROUP, which icacls cannot resolve.
let sidCache = null;
export function currentSid({ exec = execFileSync } = {}) {
  if (sidCache && exec === execFileSync) return sidCache;
  const out = String(exec("whoami", ["/user", "/fo", "csv", "/nh"], { encoding: "utf8", windowsHide: true }));
  const sid = /"(S-1-[\d-]+)"/.exec(out)?.[1];
  if (!sid) throw new Error(`whoami /user gave no SID: ${out.trim()}`);
  if (exec === execFileSync) sidCache = sid;
  return sid;
}

/** Writes JSON beside `file` with owner-only permissions, then renames it over `file` (one step for readers). */
export function writeAtomic(file, value, { platform = process.platform, restrict = restrictToUser } = {}) {
  const tmp = join(dirname(file), `.${RUNTIME_FILE}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    if (platform === "win32") restrict(tmp); // before the rename, so the file is never readable by others
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

/** True when `rec` names a live OpenSkydive service: its /health answers with the same pid and started time. */
export async function probeRuntime(rec, { fetchImpl = fetch, timeoutMs = 1500 } = {}) {
  if (!rec?.port || !rec?.pid) return false;
  try {
    const res = await fetchImpl(`http://127.0.0.1:${rec.port}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return false;
    const h = await res.json();
    return h?.name === "openskydive" && h.pid === rec.pid && (!rec.started || h.started === rec.started);
  } catch { return false; }
}

/**
 * Publishes `record` unless another live service already owns the file (a second copy keeps the first one's
 * record). Returns { written, owner } where owner is the record left in the file.
 */
export async function claimRuntime(file, record, { alive = pidAlive, probe = probeRuntime, write = writeAtomic, log = () => {} } = {}) {
  const prev = readRuntime(file);
  if (prev && prev.pid !== record.pid && alive(prev.pid) && await probe(prev)) {
    log(`runtime.json: kept; service pid ${prev.pid} on port ${prev.port} owns it`);
    return { written: false, owner: prev };
  }
  write(file, record);
  log(`runtime.json: ${file} (port ${record.port}, pid ${record.pid})`);
  return { written: true, owner: record };
}

/** Removes the file only when it is this process's own record. */
export function releaseRuntime(file, pid = process.pid) {
  const rec = readRuntime(file);
  if (rec?.pid !== pid) return false;
  rmSync(file, { force: true });
  return true;
}
