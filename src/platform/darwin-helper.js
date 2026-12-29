// Why a launched native helper exited before opening its socket (#224). The helper exits 0 at once
// when another instance holds its native.lock (native/Sources/OSDNative/main.swift), so a clean exit
// names that instance; any other exit names its code or signal.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const psComm = (pid) => execFileSync("ps", ["-o", "comm=", "-p", String(pid)]).toString().trim();
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

// "pid N (/path/OSDNative) holds <lock> but does not serve this socket", or null without a live holder.
export function lockHolder(lock, { read = (f) => readFileSync(f, "utf8"), alive = isAlive, comm = psComm } = {}) {
  let pid;
  try { pid = Number.parseInt(read(lock), 10); } catch { return null; }
  if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) return null;
  let name = "";
  try { name = comm(pid); } catch { /* unnamed */ }
  return `pid ${pid}${name ? ` (${name})` : ""} holds ${lock} but does not serve this socket`;
}

// Resolves once the spawned helper exits: {code, signal, detail}.
export function helperExit(child, lock, deps) {
  return new Promise((ok) => {
    child.once("exit", (code, signal) => {
      const detail = code === 0 ? lockHolder(lock, deps) ?? "it exited at once; another helper may have held the lock" : null;
      ok({ code, signal, detail });
    });
  });
}
