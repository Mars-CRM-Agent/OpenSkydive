import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultBaseScript, pollScript, psq, readPoll, removeTaskScript, resolveWinDir, taskScript } from "../src/release/windows.js";
import { draftNotes, shipped } from "../src/release/plan.js";

test("Windows app and helper changes count as shipped", () => {
  assert.equal(shipped(["app-win/src/OpenSkydive.Win/Shell/TrayIcon.cs"]), true);
  assert.equal(shipped(["native-win/src/main.rs"]), true);
  assert.equal(shipped(["app-winx/a.cs"]), false);
});

test("PowerShell literals double their single quotes", () => {
  assert.equal(psq("C:\\Users\\o'neil\\x"), "'C:\\Users\\o''neil\\x'");
});

test("the build task runs package.ps1 with the version and records its exit code", () => {
  const s = taskScript("C:\\w\\0.1.1", "0.1.1");
  assert.match(s, /package\.ps1' -Version '0\.1\.1' -OutDir 'C:\\w\\0\.1\.1\\out'/);
  assert.match(s, /2>&1 \| Out-File -Encoding utf8 'C:\\w\\0\.1\.1\\build\.log'/);
  assert.match(s, /done\.txt' -Value \$LASTEXITCODE$/);
});

test("draft notes name the Windows installer only when one was built", () => {
  assert.match(draftNotes("0.1.2", [], "https://x", { windows: true }), /OpenSkydive-Setup-0\.1\.2\.exe/);
  assert.doesNotMatch(draftNotes("0.1.2", [], "https://x"), /Setup/);
});

test("publish refuses an unsigned or changed Windows installer", async () => {
  process.env.OPENSKYDIVE_RELEASE_DIR = mkdtempSync(join(tmpdir(), "osd-rel-"));
  const { windowsAssets } = await import(`../src/release/run.js?${Date.now()}`);
  const dir = mkdtempSync(join(tmpdir(), "osd-win-"));
  const setup = join(dir, "OpenSkydive-Setup-0.1.2.exe");
  writeFileSync(setup, "installer");
  const sha = createHash("sha256").update("installer").digest("hex");
  const c = { version: "0.1.2", windows: { setup, setup_sha256: sha, signed: false } };
  assert.deepEqual(windowsAssets({ version: "0.1.2" }), []);
  assert.throws(() => windowsAssets(c), /not signed/);
  const assets = windowsAssets(c, { unsignedWindows: true });
  assert.equal(assets[0], setup);
  assert.match(assets[1], /OpenSkydive-Setup\.exe$/);
  assert.throws(() => windowsAssets({ ...c, windows: { ...c.windows, signed: true, setup_sha256: "0" } }), /changed since prepare/);
});

test("removing the build task checks that it is still there", () => {
  const script = removeTaskScript("OpenSkydive-release-1.2.3");
  assert.match(script, /^if \(Get-ScheduledTask -TaskName 'OpenSkydive-release-1\.2\.3' -ErrorAction SilentlyContinue\)/);
  assert.match(script, /Unregister-ScheduledTask -TaskName 'OpenSkydive-release-1\.2\.3' -Confirm:\$false/);
});

test("the build host keeps only the newest version folders", async () => {
  const { pruneScript, KEEP_BUILDS } = await import("../src/release/windows.js");
  const s = pruneScript("D:\\openskydive-release");
  assert.equal(KEEP_BUILDS, 3);
  assert.match(s, /^Get-ChildItem 'D:\\openskydive-release' -Directory/);
  assert.match(s, /-match '\^\\d\+\\\.\\d\+\\\.\\d\+'/); // version folders only, never oldws or other names
  assert.match(s, /Sort-Object LastWriteTime -Descending \| Select-Object -Skip 3 \|/);
});

test("resolveWinDir prefers OPENSKYDIVE_WIN_DIR, else D:\\ when present, else %USERPROFILE%", async () => {
  const script = defaultBaseScript();
  assert.match(script, /Test-Path 'D:\\'/);
  assert.match(script, /'D:\\openskydive-release'/);
  assert.match(script, /"\$env:USERPROFILE\\openskydive-release"/);

  let probed = 0;
  const fromEnv = await resolveWinDir({
    host: "win",
    env: { OPENSKYDIVE_WIN_DIR: "E:\\custom-release" },
    probe: () => { probed++; return "D:\\openskydive-release"; },
  });
  assert.equal(fromEnv, "E:\\custom-release");
  assert.equal(probed, 0);

  const calls = [];
  const withD = await resolveWinDir({
    host: "win",
    env: {},
    probe: (h, s) => { calls.push([h, s]); return "D:\\openskydive-release\r\n"; },
  });
  assert.equal(withD, "D:\\openskydive-release");
  assert.deepEqual(calls, [["win", script]]);

  const withoutD = await resolveWinDir({
    host: "win",
    env: {},
    probe: () => "C:\\Users\\admin\\openskydive-release",
  });
  assert.equal(withoutD, "C:\\Users\\admin\\openskydive-release");
});

test("a build task that stopped without done.txt reads as stopped, not running", () => {
  const s = pollScript("C:\\w\\0.1.49", "OpenSkydive-release-0.1.49");
  assert.match(s, /^if \(Test-Path 'C:\\w\\0\.1\.49\\done\.txt'\)/); // done.txt wins over the task state
  assert.match(s, /Get-ScheduledTask -TaskName 'OpenSkydive-release-0\.1\.49'/);
  assert.match(s, /State -in 'Running', 'Queued'\) \{ 'running'/);
  assert.deepEqual(readPoll("running"), {});
  assert.deepEqual(readPoll(""), {});
  assert.deepEqual(readPoll("0\r\n"), { code: 0 });
  assert.deepEqual(readPoll("2"), { code: 2 });
  assert.deepEqual(readPoll("stopped 2"), { stopped: "2" });
  assert.deepEqual(readPoll("stopped missing"), { stopped: "missing" });
});
