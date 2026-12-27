import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, copyFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const issPath = join(repo, "app-win", "installer", "OpenSkydive.iss");

// Extract the PowerShell script embedded in StopInstalledProcesses(Dir) so tests exercise the exact installer script.
function extractStopScript(dir, statusFile) {
  const iss = readFileSync(issPath, "utf8");
  const m = iss.match(/Script :=\s*([\s\S]*?);\s*if not Exec\(/);
  assert.ok(m, "StopInstalledProcesses PowerShell script not found in OpenSkydive.iss");
  const lines = m[1].split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let out = "";
  for (const line of lines) {
    const clean = line.replace(/\s*\+\s*$/, "");
    // Replace Pascal string concatenations of Dir and StatusFile with the actual test paths.
    const replaced = clean
      .replace("' + AddBackslash(Dir) + '", dir.endsWith("\\") ? dir : `${dir}\\`)
      .replace("' + StatusFile + '", statusFile);
    assert.ok(replaced.startsWith("'") && replaced.endsWith("'"), `unexpected Pascal line: ${line}`);
    out += replaced.slice(1, -1).replaceAll("''", "'");
  }
  return out;
}

test("OpenSkydive.iss: StopInstalledProcesses scopes by install dir, checks file locks, uses built-in message and relaunches on silent abort", () => {
  const iss = readFileSync(issPath, "utf8");
  assert.match(iss, /function PrepareToInstall\(var NeedsRestart: Boolean\): String;\s*begin\s*(?:\/\/[^\n]*\s*)?if not IsOwnFolder[^\n]*\s*begin[^}]*?Exit;\s*end;\s*Result := StopInstalledProcesses\(ExpandConstant\('\{app\}'\)\);\s*if Result = '' then Result := RecoverPrevious\(ExpandConstant\('\{app\}'\)\);\s*if Result = '' then Result := SetAsidePrevious\(ExpandConstant\('\{app\}'\)\);\s*if Result <> '' then RelaunchExistingIfSilent;\s*end;/);
  assert.match(iss, /SetupMessage\(msgErrorCloseApplications\)/, "must use Inno Setup built-in localized message");
  assert.match(iss, /Exec\(Exe, '--after-update',/, "must relaunch existing app with --after-update when silent update aborts");
  const ps = extractStopScript("C:\\FakeInstall\\", "C:\\Temp\\status.txt");
  assert.match(ps, /StartsWith\(\$d, \[StringComparison\]::OrdinalIgnoreCase\)/, "must scope strictly by install directory");
  assert.match(ps, /openskydive-native\.exe/, "must verify openskydive-native.exe lock is released");
  assert.match(ps, /\[IO\.FileShare\]::None/, "must check exclusive file access before returning 0");
  assert.match(ps, /exit 42/, "must fail explicitly when processes or files remain locked");
});

test("OpenSkydive.iss: stops lingering install-dir processes, leaves other dirs untouched, and fails when a file stays locked", { skip: process.platform !== "win32" && "Windows only" }, async () => {
  const base = mkdtempSync(join(tmpdir(), "osd-iss-stop-"));
  const installDir = join(base, "install");
  const devDir = join(base, "dev");
  const statusFile = join(base, "status.txt");
  const psExe = "powershell.exe";
  const children = [];
  try {
    // Stage a real executable (node.exe) named openskydive-native.exe in both installDir and devDir.
    const { mkdirSync } = await import("node:fs");
    mkdirSync(installDir, { recursive: true });
    mkdirSync(devDir, { recursive: true });
    const instExe = join(installDir, "openskydive-native.exe");
    const devExe = join(devDir, "openskydive-native.exe");
    copyFileSync(process.execPath, instExe);
    copyFileSync(process.execPath, devExe);

    const instProc = spawn(instExe, ["-e", "setInterval(() => {}, 60000)"], { stdio: "ignore", windowsHide: true });
    const devProc = spawn(devExe, ["-e", "setInterval(() => {}, 60000)"], { stdio: "ignore", windowsHide: true });
    children.push(instProc, devProc);
    await new Promise((r) => setTimeout(r, 400));

    // 1. Running script against installDir stops instProc and leaves devProc alive.
    const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const script1 = extractStopScript(installDir, statusFile);
    const r1 = spawnSync(psExe, ["-NoProfile", "-NonInteractive", "-Command", script1], { encoding: "utf8", windowsHide: true });
    assert.equal(r1.status, 0, `expected exit 0, got ${r1.status}: ${r1.stderr}`);
    assert.equal(isAlive(instProc.pid), false, "install-dir process must be stopped");
    assert.equal(isAlive(devProc.pid), true, "dev-dir process in another directory must stay running");

    // 2. When a file in installDir stays locked by an outside process, script fails with exit 42 and writes status.
    const psLocker = spawn(psExe, ["-NoProfile", "-NonInteractive", "-Command",
      // The image of the process stopped above stays mapped for a moment, so an open right away can fail; a failed
      // open used to print LOCKED anyway and leave the file unlocked. Retry, print LOCKED only while it holds, and hold
      // it past the script's 10 rounds, which take seconds each on a PC with many processes.
      `$f = $null; for ($i = 0; $i -lt 50 -and -not $f; $i++) { try { $f = [IO.File]::Open('${instExe}', 'Open', 'ReadWrite', 'None') } catch { Start-Sleep -Milliseconds 100 } }; if (-not $f) { exit 3 }; Write-Output 'LOCKED'; Start-Sleep 180; $f.Dispose()`],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    children.push(psLocker);
    await new Promise((ok, fail) => {
      psLocker.stdout.once("data", ok);
      psLocker.once("error", fail);
      psLocker.once("exit", () => fail(new Error("psLocker exited early")));
    });
    const r2 = spawnSync(psExe, ["-NoProfile", "-NonInteractive", "-Command", script1], { encoding: "utf8", windowsHide: true });
    assert.equal(r2.status, 42, `expected exit 42 when locked, got ${r2.status}`);
    assert.ok(existsSync(statusFile), "status file should be written");
    assert.match(readFileSync(statusFile, "utf8"), /locked:.*openskydive-native\.exe/);
  } finally {
    for (const c of children) try { c.kill(); } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 200));
    try { rmSync(base, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});
