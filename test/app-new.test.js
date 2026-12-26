// An app installed a moment ago is found by name: the kept list is read again once before anyone is told it is not here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AppInventory } from "../src/apps/inventory.js";
import { installedWin } from "../src/apps/win-probe.js";
import { findApp } from "../src/apps/resolve.js";
import { AppMemory } from "../src/apps/memory.js";
import { Aim } from "../src/agent/aim.js";
import { APPS, app, fakeDesk } from "./fake-apps.js";

const zorka = { id: "C:\\apps\\Zorka.exe", name: "Zorka", names: ["Zorka"], path: "C:\\apps\\Zorka.exe", image: "zorka.exe", aumid: "", dock: false };

test("the installed list is read again on demand, but not twice within seconds", async () => {
  let reads = 0, now = 100_000;
  const inv = new AppInventory({ os: "win32", cacheFile: null, now: () => now, running: async () => ({ apps: [], front: null }), installed: async () => (++reads > 1 ? [zorka] : []) });
  assert.equal((await inv.list()).length, 0);
  now += 10_000;
  assert.equal((await inv.list()).length, 0, "the kept list answers");
  assert.equal(findApp("Zorka", await inv.again(), { os: "win32" }).app?.id, zorka.id);
  await inv.again();
  assert.equal(reads, 2);
});

test("a shortcut the Start menu does not list yet counts, once", async () => {
  const v = { apps: [{ name: "Tavlo", aumid: "T", path: "C:\\apps\\Tavlo.exe" }], pins: [], new: [{ name: "Zorka", path: "C:\\apps\\Zorka.exe" }, { name: "Tavlo", path: "C:\\apps\\Tavlo.exe" }, { name: "Uninstall Zorka", path: "C:\\apps\\un.exe" }] };
  const l = await installedWin((cmd, args, opts, done) => done(null, JSON.stringify(v)));
  assert.deepEqual(l.map((a) => a.id), ["C:\\apps\\Tavlo.exe", "C:\\apps\\Zorka.exe"]);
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
