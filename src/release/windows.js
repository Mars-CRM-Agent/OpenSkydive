// Windows release step (docs/releasing.md, "Windows"): builds OpenSkydive-Setup-<version>.exe from one commit on a
// Windows build host reached over SSH, and copies the installer and its windows.json back.
//   OPENSKYDIVE_WIN_HOST  SSH alias of the Windows build host (required)
//   OPENSKYDIVE_WIN_DIR   work directory there (default: D:\openskydive-release when D:\ exists, else %USERPROFILE%\openskydive-release)
// The build runs as a one-shot scheduled task in the signed-in user's session (an SSH session's children die
// when the connection drops), and app-win/package.ps1 does the work: app, helper, Node runtime, service,
// required signing, installer.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { MIN_FREE_COMMIT_GIB, memoryScript, readMemory, waitForCommit } from "./win-memory.js";

const sh = (cmd, args, opts = {}) => (execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }) ?? "").trim();
const log = (line) => process.stderr.write(`release: ${line}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs a PowerShell script on the host; -EncodedCommand keeps quoting out of SSH. */
export function remotePs(host, script, { timeout = 120_000 } = {}) {
  const encoded = Buffer.from(`$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'\n${script}`, "utf16le").toString("base64");
  return sh("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host, `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`], { timeout });
}

/** PowerShell single-quoted literal. */
export const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

// The build host keeps only the newest KEEP_BUILDS version folders: each holds a 1.5 GB build tree, and 45 of them
// filled the ROG's disk on 2026-12-22 ("磁盘空间不足" in package.ps1, and sshd dropping connections).
export const KEEP_BUILDS = 3;
export const pruneScript = (base, keep = KEEP_BUILDS) =>
  `Get-ChildItem ${psq(base)} -Directory | Where-Object { $_.Name -match '^\\d+\\.\\d+\\.\\d+' } | Sort-Object LastWriteTime -Descending | ` +
  `Select-Object -Skip ${keep} | ForEach-Object { Remove-Item -Recurse -Force $_.FullName -ErrorAction SilentlyContinue }`;

/** Unregisters the build task if it is still there. */
export const removeTaskScript = (task) =>
  `if (Get-ScheduledTask -TaskName ${psq(task)} -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName ${psq(task)} -Confirm:$false }`;

/** The scheduled task's script: package.ps1 with its output in build.log and its exit code in done.txt. */
export function taskScript(dir, version) {
  return [
    `Set-Location ${psq(`${dir}\\src`)}`,
    `& powershell -NoProfile -ExecutionPolicy Bypass -File ${psq(`${dir}\\src\\app-win\\package.ps1`)} -Version ${psq(version)} -OutDir ${psq(`${dir}\\out`)} -RequireSigning 2>&1 | Out-File -Encoding utf8 ${psq(`${dir}\\build.log`)}`,
    `Set-Content -Path ${psq(`${dir}\\done.txt`)} -Value $LASTEXITCODE`,
  ].join("\n");
}

/**
 * One poll of the build: the exit code from done.txt; else "running" while the task runs, or "stopped <result>"
 * when it ended without writing done.txt (package.ps1 died, e.g. out of memory on 2026-12-24).
 */
export function pollScript(dir, task) {
  return [
    `if (Test-Path ${psq(`${dir}\\done.txt`)}) { (Get-Content ${psq(`${dir}\\done.txt`)} -Raw).Trim(); return }`,
    `$t = Get-ScheduledTask -TaskName ${psq(task)} -ErrorAction SilentlyContinue`,
    "if ($t -and $t.State -in 'Running', 'Queued') { 'running'; return }",
    "$r = if ($t) { ($t | Get-ScheduledTaskInfo).LastTaskResult } else { 'missing' }",
    "\"stopped $r\"",
  ].join("\n");
}

/** Reads one poll's output: { code } when done, { stopped } when the task ended without done.txt, else running. */
export function readPoll(out) {
  const s = String(out ?? "").trim();
  if (s === "" || s === "running") return {};
  const m = /^stopped (.*)$/.exec(s);
  if (m) return { stopped: m[1] };
  return { code: Number(s) };
}

async function retry(what, fn, tries = 5) {
  for (let i = 1; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= tries) throw new Error(`${what}: ${e.stderr?.toString().trim() || e.message}`);
      log(`${what} failed (${i}/${tries}), retrying`);
      await sleep(5000 * i);
    }
  }
}

/** PowerShell snippet for the default release base: D:\openskydive-release when D:\ exists, else %USERPROFILE%\openskydive-release. */
export const defaultBaseScript = () =>
  "if (Test-Path 'D:\\') { 'D:\\openskydive-release' } else { \"$env:USERPROFILE\\openskydive-release\" }";

/** Resolves the remote release directory: OPENSKYDIVE_WIN_DIR when set, else probes the host for D:\ or %USERPROFILE%. */
export async function resolveWinDir({ host, env = process.env, probe = (h, s) => retry("remote release dir", () => remotePs(h, s)) } = {}) {
  if (env.OPENSKYDIVE_WIN_DIR) return env.OPENSKYDIVE_WIN_DIR;
  return String(await probe(host, defaultBaseScript())).trim();
}

/**
 * Builds the Windows installer of `rev` in the git repository `src` as `version`, into `outDir`.
 * Returns { setup, stable, setup_sha256, signed, executables, log } with local paths.
 */
export async function buildWindows({ src, rev = "HEAD", version, outDir, host = process.env.OPENSKYDIVE_WIN_HOST, timeoutMin = 60 }) {
  if (!host) throw new Error("set OPENSKYDIVE_WIN_HOST to the SSH alias of a Windows build host (or pass --no-windows)");
  mkdirSync(outDir, { recursive: true });
  const archive = join(outDir, "source.zip");
  sh("git", ["-C", src, "archive", "--format=zip", "-o", archive, rev]);
  const base = await resolveWinDir({ host });
  const dir = `${base}\\${version}`;
  const task = `OpenSkydive-release-${version}`;
  log(`windows: ${host} ${dir}`);
  await retry("remote prepare", () => remotePs(host, [
    `Unregister-ScheduledTask -TaskName ${psq(task)} -Confirm:$false -ErrorAction SilentlyContinue`,
    `Remove-Item -Recurse -Force -ErrorAction SilentlyContinue ${psq(dir)}`,
    `New-Item -ItemType Directory -Force ${psq(`${dir}\\out`)} | Out-Null`,
  ].join("\n")));
  const remoteZip = `${dir}\\source.zip`;
  await retry("upload", () => sh("scp", ["-q", "-o", "BatchMode=yes", archive, `${host}:${remoteZip.replace(/\\/g, "/")}`], { timeout: 600_000 }));
  rmSync(archive, { force: true });
  // Too little free commit kills the build part-way (win-memory.js); wait for it before registering the task.
  const min = Number(process.env.OPENSKYDIVE_WIN_MIN_COMMIT_GIB) || MIN_FREE_COMMIT_GIB;
  const mem = await waitForCommit({ read: () => readMemory(remotePs(host, memoryScript())), min, sleep, log });
  log(`windows: ${mem.commit_gib} GiB free commit, ${mem.phys_gib} GiB free physical`);
  await retry("start build", () => remotePs(host, [
    `Expand-Archive ${psq(remoteZip)} ${psq(`${dir}\\src`)} -Force`,
    `Set-Content -Encoding UTF8 ${psq(`${dir}\\build.ps1`)} -Value ${psq(taskScript(dir, version))}`,
    `$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File "' + ${psq(`${dir}\\build.ps1`)} + '"')`,
    "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited",
    "$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries",
    `Register-ScheduledTask -TaskName ${psq(task)} -Action $a -Principal $p -Settings $s -Force | Out-Null`,
    `Start-ScheduledTask -TaskName ${psq(task)}`,
  ].join("\n"), { timeout: 300_000 }));
  log("windows: building (app-win/package.ps1)");
  const deadline = Date.now() + timeoutMin * 60_000;
  let code = null;
  let stops = 0;
  while (code === null) {
    if (Date.now() > deadline) throw new Error(`windows build did not finish in ${timeoutMin} min (${dir}\\build.log)`);
    await sleep(20_000);
    let poll;
    try { poll = readPoll(remotePs(host, pollScript(dir, task))); } catch { continue; /* the host dropped the connection; the task keeps running */ }
    if (poll.code !== undefined) code = poll.code;
    else if (poll.stopped === undefined) stops = 0;
    // Twice in a row, so done.txt written just after the first look still counts.
    else if (++stops >= 2) throw new Error(`windows build task stopped without done.txt (last result ${poll.stopped}); see ${dir}\\build.log on ${host}`);
  }
  const buildLog = join(outDir, "windows-build.log");
  await retry("download log", () => sh("scp", ["-q", "-o", "BatchMode=yes", `${host}:${dir.replace(/\\/g, "/")}/build.log`, buildLog]));
  // A task that is already gone is not an error: Unregister-ScheduledTask still fails the PowerShell exit code.
  await retry("remove task", () => remotePs(host, removeTaskScript(task)));
  try { remotePs(host, pruneScript(base), { timeout: 600_000 }); } catch (e) { log(`windows: old build folders not pruned: ${e.message}`); }
  if (code !== 0) throw new Error(`windows build failed (exit ${code}); see ${buildLog}`);
  const files = [`OpenSkydive-Setup-${version}.exe`, "windows.json"];
  for (const f of files) {
    await retry(`download ${f}`, () => sh("scp", ["-q", "-o", "BatchMode=yes", `${host}:${dir.replace(/\\/g, "/")}/out/${f}`, join(outDir, f)], { timeout: 600_000 }));
  }
  const setup = join(outDir, files[0]);
  const meta = JSON.parse(readFileSync(join(outDir, "windows.json"), "utf8").replace(/^\uFEFF/, ""));
  if (meta.signed !== true) throw new Error("the Windows build did not report a signed installer");
  const setup_sha256 = createHash("sha256").update(readFileSync(setup)).digest("hex");
  if (meta.setup_sha256 !== setup_sha256) throw new Error("the downloaded installer does not match the host's sha256");
  return { version, setup, setup_sha256, signed: meta.signed, node: meta.node, executables: meta.executables, log: buildLog };
}

/**
 * The Windows installer twice: OpenSkydive-Setup-X.Y.Z.exe and OpenSkydive-Setup.exe (the fixed name the home
 * page links). Refuses changed or unsigned installers.
 */
export function windowsAssets(c) {
  if (!c.windows) return [];
  const w = c.windows;
  if (createHash("sha256").update(readFileSync(w.setup)).digest("hex") !== w.setup_sha256) throw new Error("the candidate Windows installer changed since prepare");
  if (w.signed !== true) throw new Error("the Windows installer is not signed (docs/releasing.md, Windows signing)");
  const stable = join(dirname(w.setup), "OpenSkydive-Setup.exe");
  copyFileSync(w.setup, stable);
  return [w.setup, stable];
}
