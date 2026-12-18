// Optional hostq (PostgreSQL unified queue) integration.
// When `~/.local/bin/hostq` (or `OPENSKYDIVE_HOSTQ_BIN`) is installed on this host, live-queue
// and HTTP `/mcp` desktop actions share the host-wide `mac-desktop` PG lease so out-of-queue
// sessions cannot steal foreground focus. On hosts without `hostq` (or in isolated temp-dir tests),
// every helper returns null and OpenSkydive falls back seamlessly to its built-in file locks.
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const LEASE_ENV = "HOSTQ_LEASE_TOKENS";
export const DESKTOP_LANE = "mac-desktop";

export function hostqBin() {
  if (process.env.OPENSKYDIVE_HOSTQ === "0" || process.env.OPENSKYDIVE_QUEUE_DIR) return null;
  const candidate = process.env.OPENSKYDIVE_HOSTQ_BIN || join(homedir(), ".local", "bin", "hostq");
  return existsSync(candidate) ? candidate : null;
}

export function parseLeaseTokens(raw = process.env[LEASE_ENV] ?? "") {
  const map = new Map();
  for (const part of String(raw).split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && v) map.set(k, v);
  }
  return map;
}

export function formatLeaseTokens(map) {
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join(";");
}

export function extractLeaseToken(req, lane = DESKTOP_LANE) {
  const hdr = req?.headers?.["x-hostq-lease"];
  if (typeof hdr === "string" && hdr.trim()) return hdr.trim();
  return parseLeaseTokens().get(lane) ?? null;
}

function runAsync(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, args, { encoding: "utf8", maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

export async function acquireLease({ lane = DESKTOP_LANE, prio = 2, ttl = 30, waitS = null, label = "openskydive", pid = process.pid } = {}) {
  const bin = hostqBin();
  if (!bin) return null;
  const args = ["lease", "acquire", "--lane", lane, "--prio", String(prio), "--ttl", String(ttl), "--label", label, "--pid", String(pid), "--json"];
  if (waitS !== null && waitS !== undefined) args.push("--wait-s", String(waitS));
  const res = await runAsync(bin, args);
  let parsed = null;
  try { parsed = JSON.parse(res.stdout.trim()); } catch { /* non-json */ }
  if (res.code === 0 && parsed) return parsed;
  const err = new Error(parsed?.error || res.stderr.trim() || `hostq lease acquire failed (exit ${res.code})`);
  err.code = res.code === 75 ? "LOCKED" : "HOSTQ_ERROR";
  throw err;
}

export async function renewLease(token, ttl = 600) {
  const bin = hostqBin();
  if (!bin || !token) return false;
  const res = await runAsync(bin, ["lease", "renew", "--token", token, "--ttl", String(ttl)]);
  return res.code === 0;
}

export function releaseLeaseSync(token, state = "finished") {
  const bin = hostqBin();
  if (!bin || !token) return;
  try { execFileSync(bin, ["lease", "release", "--token", token, "--state", state], { stdio: "ignore", timeout: 5000 }); } catch { /* best effort */ }
}

export async function releaseLease(token, state = "finished") {
  const bin = hostqBin();
  if (!bin || !token) return;
  await runAsync(bin, ["lease", "release", "--token", token, "--state", state]);
}

export async function checkLease(lane = DESKTOP_LANE, token = null) {
  const bin = hostqBin();
  if (!bin) return { enabled: false, valid: true, busy: false, holders: [] };
  const args = ["lease", "check", "--lane", lane, "--json"];
  if (token) args.push("--token", token);
  const res = await runAsync(bin, args);
  try {
    const parsed = JSON.parse(res.stdout.trim());
    return { enabled: true, ...parsed };
  } catch {
    return { enabled: true, valid: false, busy: false, holders: [] };
  }
}

export function printLaneStatusSync(lane = DESKTOP_LANE) {
  const bin = hostqBin();
  if (!bin) return false;
  try {
    const out = execFileSync(bin, ["lanes", "--lane", lane], { encoding: "utf8", timeout: 5000 });
    process.stdout.write(out);
    return true;
  } catch { return false; }
}
