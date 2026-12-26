// An app installed a moment ago is found by name: new ones are looked for with every list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppInventory } from "../src/apps/inventory.js";
import { newLinksWin } from "../src/apps/win-probe.js";
import { findApp } from "../src/apps/resolve.js";
import { AppMemory } from "../src/apps/memory.js";
import { Aim } from "../src/agent/aim.js";
import { APPS, app, fakeDesk } from "./fake-apps.js";

const zorka = { id: "C:\\apps\\Zorka.exe", name: "Zorka", names: ["Zorka"], path: "C:\\apps\\Zorka.exe", image: "zorka.exe", aumid: "", dock: false };

test("an app installed since the list was read is in the next one, without reading everything again", async () => {
  let reads = 0, now = 100_000, more = [];
  const inv = new AppInventory({ os: "win32", cacheFile: null, now: () => now, running: async () => ({ apps: [], front: null }), installed: async () => { reads++; return []; }, added: async () => more });
  assert.equal((await inv.list()).length, 0);
  more = [zorka];
  now += 1500;
  assert.equal(findApp("Zorka", await inv.list(), { os: "win32" }).app?.id, zorka.id);
  now += 1500;
  assert.equal((await inv.list()).length, 1, "once, however often it is looked for");
  assert.equal(findApp("Zorka", inv.known, { os: "win32" }).app?.id, zorka.id, "and the words need no planner");
  assert.equal(reads, 1);
});

test("only new shortcuts of programs the list lacks are resolved", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-menu-")), asked = [];
  mkdirSync(join(dir, "Tools"));
  for (const f of ["Zorka.lnk", "Tavlo.lnk", "Uninstall Zorka.lnk", "Readme.txt", join("Tools", "左卡.lnk")]) writeFileSync(join(dir, f), "");
  const host = { ask: async (l) => { const f = Buffer.from(l.split(" ")[1], "base64").toString(); asked.push(f); return { path: f.includes("左卡") ? "C:\\notes.txt" : "C:\\apps\\Zorka.exe" }; } };
  const known = [{ name: "Tavlo", path: "C:\\apps\\Tavlo.exe" }];
  const l = await newLinksWin(known, { dirs: [dir, join(dir, "none")], host });
  assert.deepEqual(l.map((a) => [a.id, a.name, a.image]), [["C:\\apps\\Zorka.exe", "Zorka", "zorka.exe"]]);
  assert.deepEqual(asked.sort(), [join(dir, "Tools", "左卡.lnk"), join(dir, "Zorka.lnk")].sort());
  assert.deepEqual(await newLinksWin(known, { dirs: [dir], host, now: Date.now() + 2 * 3600_000 }), [], "older ones are second names of system tools");
  rmSync(dir, { recursive: true });
});

const heed = async (text, after = APPS()) => {
  let asked = 0;
  const apps = { known: APPS(), list: async () => APPS(), again: async () => { asked++; return after; } };
  const aim = new Aim({ id: "r", said: [text], rt: {} }, { apps, memory: new AppMemory(), os: "darwin", desk: fakeDesk() });
  return { lines: await aim.begin(text), aim, asked: () => asked };
};

test("a name the list lacks is looked for once more before the planner is told it is not here", async () => {
  const found = await heed("打开 Zorka", [...APPS(), app("com.example.zorka", "Zorka")]);
  assert.match(found.lines, /The user's "Zorka" is Zorka \(com\.example\.zorka\)/);
  assert.doesNotMatch(found.lines, /No app on this computer/);
  const missing = await heed("打开蓝鲸记账本");
  assert.match(missing.lines, /No app on this computer is called "蓝鲸记账本"/);
  assert.equal(missing.asked(), 1);
});

test("a known app or a website does not wait for another read", async () => {
  assert.equal((await heed("打开微信")).asked(), 0);
  assert.equal((await heed("打开蓝鲸官网")).asked(), 0);
});
