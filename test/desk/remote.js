// The commands a desk test uses to reach the Windows test PC and its shared desktop, all replaceable through the
// environment so tests and other hosts can stand in: DESK_WIN_PS (win-ps: PowerShell over SSH, --interactive runs in
// the signed-in session through a one-shot scheduled task), DESK_WIN_LOCK (win-lock: the host-wide desktop queue),
// DESK_SCP and DESK_WIN_HOST (file copies).
import { spawn, spawnSync } from "node:child_process";

export const commands = () => ({
  ps: process.env.DESK_WIN_PS || "win-ps",
  lock: process.env.DESK_WIN_LOCK || "win-lock",
  scp: process.env.DESK_SCP || "scp",
  host: process.env.DESK_WIN_HOST || "win",
});

/** A Windows path as scp takes it: host:C:/a/b. */
export const scpPath = (host, winPath) => `${host}:${winPath.replace(/\\/g, "/")}`;

/** PowerShell single-quoted literal. */
export const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** Runs a PowerShell command on the test PC; session 0 unless interactive. Resolves {code, out}. */
export function winPs(command, { interactive = false, timeout = 60 } = {}) {
  const c = commands();
  const args = [...(interactive ? ["--interactive"] : []), "--timeout", String(timeout), "-c", command];
  const r = spawnSync(c.ps, args, { encoding: "utf8", maxBuffer: 32 << 20, timeout: (timeout + 30) * 1000 });
  return { code: r.status ?? 124, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.replace(/\r/g, "") };
}

/** Copies local files into a Windows folder (created first). */
export function copyTo(files, winDir) {
  const c = commands();
  const mk = winPs(`New-Item -ItemType Directory -Force ${psq(winDir)} | Out-Null; 'ready'`);
  if (!mk.out.includes("ready")) throw new Error(`cannot create ${winDir}: ${mk.out.slice(0, 300)}`);
  const r = spawnSync(c.scp, ["-q", ...files, scpPath(c.host, winDir) + "/"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`copy to ${winDir} failed: ${r.stderr}`);
}

/** Copies a Windows folder back (recursively) into a local folder. */
export function copyBack(winDir, localDir) {
  const c = commands();
  const r = spawnSync(c.scp, ["-q", "-r", scpPath(c.host, winDir), localDir], { encoding: "utf8" });
  return r.status === 0 ? "" : String(r.stderr).trim();
}

/** The event lines a batch has written so far. */
export function readEvents(winDir) {
  const r = winPs(`if (Test-Path ${psq(winDir + "\\events.jsonl")}) { Get-Content ${psq(winDir + "\\events.jsonl")} -Encoding UTF8 }`, { timeout: 30 });
  return r.out.split("\n").filter((l) => l.trim().startsWith("{"));
}

/** Runs `argv` under the desktop lock (queued in order, never ahead of others); resolves the exit code. */
export function underLock(owner, argv, { waitS = 21600, sound = false, onLine = () => {} } = {}) {
  const c = commands();
  return new Promise((ok) => {
    const p = spawn(c.lock, ["run", "--owner", owner, "--wait", String(waitS), sound ? "--sound" : "--silent", "--", ...argv], { stdio: ["ignore", "pipe", "pipe"] });
    const each = (d) => String(d).split("\n").filter(Boolean).forEach(onLine);
    p.stdout.on("data", each); p.stderr.on("data", each);
    p.on("error", (e) => { onLine(`lock: ${e.message}`); ok(127); });
    p.on("exit", (code) => ok(code ?? 1));
  });
}
