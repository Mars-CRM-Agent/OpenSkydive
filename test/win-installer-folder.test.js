import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { issPath, iscc, testAppId, testScript, compile } from "./win-installer-fixture.js";

test("OpenSkydive.iss: a chosen folder is taken only when it is OpenSkydive's own", () => {
  const iss = readFileSync(issPath, "utf8");
  assert.match(iss, /^DisableDirPage=auto$/m, "a first install asks, an upgrade stays where it is");
  assert.match(iss, /function PrepareToInstall[\s\S]*?if not IsOwnFolder[\s\S]*?StopInstalledProcesses/,
    "also checked for /DIR= and silent runs, before anything is stopped or moved");
  assert.doesNotMatch(iss, /^Type: filesandordirs; Name: "\{app\}"$/m, "uninstall must not delete the whole folder");
  assert.match(iss, /^Type: files; Name: "\{app\}\\\.install-complete"$/m);
});

test("OpenSkydive.iss: installing to and uninstalling from a chosen folder leaves other files alone", {
  skip: !iscc && "needs Windows and Inno Setup (ISCC.exe)", timeout: 300_000,
}, async () => {
  const base = mkdtempSync(join(tmpdir(), "osd-iss-folder-"));
  const chosen = join(base, "chosen"), app = join(chosen, "Open Skydive 安装"), prev = `${app}.previous`;
  const busy = join(base, "busy");
  const setup = (dir, log) => spawnSync(join(base, "out", "OpenSkydive-Setup-1.exe"),
    ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", `/DIR=${dir}`, `/LOG=${join(base, log)}`], { windowsHide: true });
  const uninstall = () => spawnSync(join(app, "unins000.exe"), ["/VERYSILENT", "/SUPPRESSMSGBOXES"], { windowsHide: true });
  let drive = null;
  try {
    const iss = join(base, "test.iss");
    writeFileSync(iss, testScript().replace(/^#include "SetAside\.iss"$/m, `#include "${join(dirname(issPath), "SetAside.iss")}"`));
    const built = compile(base, "1", iss);
    assert.equal(built.status, 0, built.output);

    mkdirSync(busy);
    writeFileSync(join(busy, "my-notes.txt"), "mine");
    assert.notEqual(setup(busy, "busy.log").status, 0, "a folder holding other files is refused");
    assert.deepEqual(readdirSync(busy), ["my-notes.txt"]);

    const root = join(base, "root");
    mkdirSync(root);
    drive = [..."TUVWXY"].find((l) => !existsSync(`${l}:\\`));
    assert.equal(spawnSync("subst.exe", [`${drive}:`, root]).status, 0);
    assert.notEqual(setup(`${drive}:\\`, "root.log").status, 0, "a new install in a drive root is refused");
    assert.deepEqual(readdirSync(root), []);

    // <dir>.previous belongs to SetAside.iss; someone else's folder of that name must not be moved.
    mkdirSync(prev, { recursive: true });
    writeFileSync(join(prev, "photo.jpg"), "mine");
    assert.notEqual(setup(app, "foreign-previous.log").status, 0);
    assert.equal(existsSync(app), false);
    assert.deepEqual(readdirSync(prev), ["photo.jpg"]);
    rmSync(prev, { recursive: true });

    mkdirSync(app, { recursive: true });
    assert.equal(setup(app, "install.log").status, 0, "an empty folder is taken, spaces and Chinese included");
    assert.equal(existsSync(join(app, "OpenSkydive.exe")), true);

    writeFileSync(join(app, "my-notes.txt"), "mine");
    mkdirSync(prev);
    writeFileSync(join(prev, "photo.jpg"), "mine");
    uninstall();
    for (let i = 0; i < 60 && existsSync(join(app, "unins000.exe")); i++) await new Promise((r) => setTimeout(r, 500));
    await new Promise((r) => setTimeout(r, 1000));
    assert.deepEqual(readdirSync(app), ["my-notes.txt"]);
    assert.deepEqual(readdirSync(prev), ["photo.jpg"]);
  } finally {
    if (drive) spawnSync("subst.exe", [`${drive}:`, "/d"]);
    if (existsSync(join(app, "unins000.exe"))) uninstall();
    spawnSync("reg.exe", ["delete", `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${testAppId}_is1`, "/f"], { windowsHide: true });
    await new Promise((r) => setTimeout(r, 500));
    try { rmSync(base, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});
