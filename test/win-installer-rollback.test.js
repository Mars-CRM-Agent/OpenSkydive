import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, copyFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const issPath = process.env.OSD_TEST_ISS || join(repo, "app-win", "installer", "OpenSkydive.iss");
const iconPath = join(repo, "app-win", "src", "OpenSkydive.Win", "Assets", "OpenSkydive.ico");
const testAppId = "{0D5E2F7A-5B1C-4C2E-9E64-0A57E57B0000}";

test("OpenSkydive.iss: an upgrade moves the previous install aside and puts it back unless it completes", () => {
  const iss = readFileSync(issPath, "utf8");
  const aside = readFileSync(join(dirname(issPath), "SetAside.iss"), "utf8");
  assert.doesNotMatch(iss, /^\[InstallDelete\]/m, "nothing may be deleted from the previous install before it is set aside");
  assert.match(iss, /^#include "SetAside\.iss"$/m);
  assert.match(aside, /if not RenameFile\(AppDir, PreviousOf\(AppDir\)\) then\s*begin[\s\S]*?Result := SetupMessage\(msgErrorCloseApplications\);/,
    "a failed move must abort before [Files]");
  assert.match(aside, /SaveStringToFile\(AddBackslash\(App\) \+ CompleteMarker[\s\S]*?InstallDone := True;\s*CarryOver\(PreviousDir, App, True\);\s*DelTree\(PreviousDir/,
    "the previous install is removed only after a complete install, once its extra files moved over");
  assert.match(iss, /procedure DeinitializeSetup;\s*begin\s*RestorePrevious;\s*end;/);
  assert.match(aside, /RenameFile\(PreviousDir, AppDir\) then[\s\S]*?RelaunchExistingIfSilent;/,
    "a silent in-app update that failed relaunches the restored version");
  assert.match(iss, /DelTree\(PreviousOf\(ExpandConstant\('\{app\}'\)\)/, "the uninstaller removes a leftover copy");
});

function findIscc() {
  if (process.env.OPENSKYDIVE_ISCC) return process.env.OPENSKYDIVE_ISCC;
  const roots = [join(process.env.LOCALAPPDATA || "", "Programs"), process.env["ProgramFiles(x86)"], process.env.ProgramFiles];
  for (const root of roots.filter(Boolean)) {
    for (const v of ["Inno Setup 7", "Inno Setup 6"]) {
      const p = join(root, v, "ISCC.exe");
      if (existsSync(p)) return p;
    }
  }
  return null;
}
const iscc = process.platform === "win32" ? findIscc() : null;

// A copy of the real script under its own AppId, without the sections that touch shared state (Start menu,
// openskydive:// scheme, Run value, launching the app), plus one file into lockDir after everything else, so a
// handle held on it fails the install after all program files were written.
function testScript(lockDir) {
  const iss = readFileSync(issPath, "utf8")
    .replace(/^AppId=.*$/m, `AppId={${testAppId}`)
    .replace(/^#include "SetAside\.iss"$/m, `#include "${join(dirname(issPath), "SetAside.iss")}"`)
    .replace(/^\[(Icons|Registry|Run)\][\s\S]*?(?=^\[)/gm, "");
  return iss.replace(/^(Source: "\{#StageDir\}\\\*".*)$/m,
    `$1\nSource: "{#StageDir}\\..\\late.txt"; DestDir: "${lockDir}"; Flags: ignoreversion`);
}

function stage(dir, version) {
  for (const sub of ["runtime", join("service", "bin"), "Assets"]) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, "OpenSkydive.exe"), `app ${version}`);
  writeFileSync(join(dir, "runtime", "node.exe"), `node ${version}`);
  writeFileSync(join(dir, "service", "bin", "openskydive.js"), `service ${version}`);
  writeFileSync(join(dir, "Assets", "icon.png"), `icon ${version}`);
  writeFileSync(join(dir, "service", `only-in-${version}.js`), version);
}

test("OpenSkydive.iss: failed, interrupted and completed upgrades keep a working install and the user's files", {
  skip: !iscc && "needs Windows and Inno Setup (ISCC.exe)", timeout: 300_000,
}, async () => {
  const base = mkdtempSync(join(tmpdir(), "osd-iss-rollback-"));
  const app = join(base, "app"), prev = `${app}.previous`, lockDir = join(base, "locked"), out = join(base, "out");
  let locker = null;
  const read = (...p) => readFileSync(join(app, ...p), "utf8");
  const has = (...p) => existsSync(join(app, ...p));
  const setup = (version, log) => spawnSync(join(out, `OpenSkydive-Setup-${version}.exe`),
    ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", `/DIR=${app}`, `/LOG=${join(base, log)}`], { windowsHide: true });
  const logOf = (log) => readFileSync(join(base, log), "utf8");
  try {
    mkdirSync(lockDir, { recursive: true });
    const iss = join(base, "test.iss");
    writeFileSync(iss, testScript(lockDir));
    for (const v of ["1", "2"]) {
      const dir = join(base, `v${v}`, "stage");
      stage(dir, v);
      writeFileSync(join(base, `v${v}`, "late.txt"), v);
      const r = spawnSync(iscc, ["/Q", `/DAppVersion=${v}.0.0`, `/DStageDir=${dir}`, `/DOutDir=${out}`, `/DIconFile=${iconPath}`,
        `/FOpenSkydive-Setup-${v}`, iss], { encoding: "utf8", windowsHide: true });
      assert.equal(r.status, 0, `ISCC ${v}: ${r.stdout}${r.stderr}`);
    }

    // First install into a directory of our own (/DIR, as a custom location would be).
    assert.equal(setup("1", "install-1.log").status, 0);
    assert.equal(read("runtime", "node.exe"), "node 1");
    assert.equal(has(".install-complete"), true);
    // Files the package does not ship: the user's, at the top and in a shipped folder.
    writeFileSync(join(app, "user-notes.txt"), "mine");
    writeFileSync(join(app, "Assets", "custom.png"), "mine");

    // 1. A handle held on a file Setup writes last makes it fail after every program file was written.
    copyFileSync(join(base, "v1", "late.txt"), join(lockDir, "late.txt"));
    locker = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `$f = [IO.File]::Open('${join(lockDir, "late.txt")}', 'Open', 'ReadWrite', 'None'); Write-Output 'LOCKED'; Start-Sleep 120`],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    await new Promise((ok, fail) => { locker.stdout.once("data", ok); locker.once("exit", () => fail(new Error("locker exited"))); });
    assert.notEqual(setup("2", "upgrade-failed.log").status, 0, "the upgrade must fail while the file is locked");
    assert.equal(read("OpenSkydive.exe"), "app 1");
    assert.equal(read("runtime", "node.exe"), "node 1");
    assert.equal(read("service", "bin", "openskydive.js"), "service 1");
    assert.equal(has("service", "only-in-2.js"), false);
    assert.equal(read("user-notes.txt"), "mine");
    assert.equal(existsSync(prev), false);
    assert.match(logOf("upgrade-failed.log"), /RestorePrevious: put the previous install back/);
    locker.kill();
    await new Promise((r) => locker.once("exit", r));
    locker = null;

    // 2. Setup killed between the move and the end: only <app>.previous and a partial <app> without the marker.
    renameSync(app, prev);
    mkdirSync(join(app, "runtime"), { recursive: true });
    writeFileSync(join(app, "runtime", "node.exe"), "partial");
    assert.equal(setup("2", "upgrade-after-kill.log").status, 0);
    assert.match(logOf("upgrade-after-kill.log"), /An earlier upgrade did not complete: moving .* back/);

    // 3. The completed upgrade: new program files, service\ replaced whole, the user's files kept, no copy left.
    assert.equal(read("OpenSkydive.exe"), "app 2");
    assert.equal(read("runtime", "node.exe"), "node 2");
    assert.equal(read("service", "only-in-2.js"), "2");
    assert.equal(has("service", "only-in-1.js"), false, "service\\ is replaced whole, as before");
    assert.equal(read("Assets", "icon.png"), "icon 2");
    assert.equal(read("user-notes.txt"), "mine");
    assert.equal(read("Assets", "custom.png"), "mine");
    assert.equal(existsSync(prev), false, "a complete upgrade removes the previous install");

    // 4. A copy a completed upgrade could not delete goes with the next Setup, then with the uninstaller.
    mkdirSync(join(prev, "runtime"), { recursive: true });
    writeFileSync(join(prev, "runtime", "node.exe"), "stale");
    assert.equal(setup("2", "reinstall.log").status, 0);
    assert.match(logOf("reinstall.log"), /left by a completed upgrade/);
    assert.equal(existsSync(prev), false);
    assert.equal(read("runtime", "node.exe"), "node 2");
    mkdirSync(prev, { recursive: true });
    writeFileSync(join(prev, "stale.txt"), "stale");
    spawnSync(join(app, "unins000.exe"), ["/VERYSILENT", "/SUPPRESSMSGBOXES"], { windowsHide: true });
    for (let i = 0; i < 60 && (existsSync(prev) || has("OpenSkydive.exe")); i++) await new Promise((r) => setTimeout(r, 500));
    assert.equal(existsSync(prev), false, "the uninstaller removes a leftover copy");
    assert.equal(has("OpenSkydive.exe"), false);
  } finally {
    if (locker) locker.kill();
    if (existsSync(join(app, "unins000.exe"))) spawnSync(join(app, "unins000.exe"), ["/VERYSILENT", "/SUPPRESSMSGBOXES"], { windowsHide: true });
    spawnSync("reg.exe", ["delete", `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${testAppId}_is1`, "/f"], { windowsHide: true });
    await new Promise((r) => setTimeout(r, 500));
    try { rmSync(base, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});
