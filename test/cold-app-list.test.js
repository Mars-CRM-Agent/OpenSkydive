// A request sent right after the service started: on Windows the first read of the running apps takes seconds, and
// until it was in the list was empty, so "打开计算器" was answered with "not found on this computer".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppInventory } from "../src/apps/inventory.js";
import { installedWin } from "../src/apps/win-probe.js";
import { AppMemory } from "../src/apps/memory.js";
import { Aim } from "../src/agent/aim.js";
import { fakeDesk } from "./fake-apps.js";

const CALC_ID = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
const entry = (id, name, names = [name], more = {}) => ({ id, name, names, path: "", image: "", aumid: id, dock: false, ...more });
const CALC = entry(CALC_ID, "计算器", ["计算器", "Calculator"]);
const PAINT = entry("Microsoft.Paint_8wekyb3d8bbwe!App", "画图", ["画图", "Paint"]);
const EDGE = entry("C:\\Edge\\msedge.exe", "Microsoft Edge", ["Microsoft Edge"], { path: "C:\\Edge\\msedge.exe", image: "msedge.exe", aumid: "MSEdge" });
const INSTALLED = [CALC, PAINT, EDGE];
// A portable program: it runs, and the Start menu does not have it.
const ZORKA = { id: "zorka.exe", name: "Zorka", image: "zorka.exe", path: "D:\\tools\\zorka.exe", aumid: "", hidden: false, windows: [] };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const NEVER = () => new Promise(() => {});

/** The app list of a service that just started; `cached`: an earlier run left its list on disk. */
function cold(t, { cached = true, running = async () => ({ apps: [ZORKA], front: null }), runningMs = 0, installed = async () => INSTALLED } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-cold-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, "apps.json");
  if (cached) writeFileSync(cacheFile, JSON.stringify({ version: 1, os: "win32", apps: INSTALLED }));
  const n = { running: 0, installed: 0 };
  const apps = new AppInventory({ os: "win32", cacheFile, running: async () => { n.running++; await sleep(runningMs); return running(n.running); }, installed: async () => { n.installed++; return installed(n.installed); } });
  const logs = [], said = [];
  const aim = new Aim({ id: "r", context: {}, said, rt: {} }, { apps, memory: new AppMemory(), os: "win32", desk: fakeDesk(), has: async () => false, browser: async () => ({ app: "msedge.exe" }), log: (s) => logs.push(s) });
  return { apps, aim, n, logs };
}

test("an installed app is known from the list on disk while the running apps are still read", async (t) => {
  for (const [text, name] of [["打开计算器，算一下128乘以46", "计算器"], ["打开计算器", "计算器"], ["打开画图", "画图"]]) {
    const { apps, aim } = cold(t, { running: NEVER });
    apps.warm();
    const t0 = Date.now(), lines = await aim.begin(text);
    assert.match(lines, new RegExp(`The user's "${name}" is ${name} \\(`), text);
    assert.doesNotMatch(lines, /No app on this computer/);
    assert.ok(Date.now() - t0 < 1500, `${text}: an exact name waits for nothing more`);
    assert.equal(apps.ready, false);
  }
});

test("a call for an installed app is let through while the running apps are still read", async (t) => {
  const { apps, aim } = cold(t, { running: NEVER });
  apps.warm();
  await aim.begin("12 乘以 34 等于多少？");
  assert.equal(await aim.check("open_app", { app: "Calculator" }), null);
  assert.equal(await aim.check("type_text", { app: CALC_ID, text: "12*34=" }), null);
});

test("a name the list on disk lacks waits for the whole list: an app that runs, the default browser", async (t) => {
  const a = cold(t, { runningMs: 1000 });
  a.apps.warm();
  assert.match(await a.aim.begin("打开 Zorka，新建一页"), /The user's "Zorka" is Zorka \(zorka\.exe\), running/);
  assert.equal(a.n.running, 1, "whoever asks meanwhile gets the read under way");
  const b = cold(t, { cached: false, runningMs: 1000 });
  assert.match(await b.aim.begin("打开浏览器，看看新闻"), /is Microsoft Edge/);
});

test("without a list on disk the first read is waited for", async (t) => {
  const { apps, aim } = cold(t, { cached: false, installed: async () => { await sleep(1000); return INSTALLED; } });
  apps.warm();
  assert.match(await aim.begin("打开计算器，算一下128乘以46"), /The user's "计算器" is 计算器/);
});

test("an app that is not here is still said not to be, once the whole list is in", async (t) => {
  const { apps, aim } = cold(t, { runningMs: 1000 });
  apps.warm();
  assert.match(await aim.begin("打开蓝鲸记账本，记一笔"), /No app on this computer is called "蓝鲸记账本"/);
  assert.match(await aim.check("open_app", { app: "NoSuchAppXYZ" }) ?? "", /no app here is "NoSuchAppXYZ"/);
});

test("a first read that fails is tried again, and nothing is called missing when that fails too", async (t) => {
  const once = cold(t, { running: async (n) => { if (n === 1) throw new Error("did not answer"); return { apps: [ZORKA], front: null }; } });
  assert.match(await once.aim.begin("打开 Zorka，新建一页"), /The user's "Zorka" is Zorka/);
  const never = cold(t, { running: async () => { throw new Error("did not answer"); } });
  const lines = await never.aim.begin("打开 Zorka，新建一页");
  assert.doesNotMatch(lines, /No app on this computer/);
  assert.match(lines, /whether "Zorka" is installed is not known/);
  assert.equal(await never.aim.check("open_app", { app: "Zorka" }), null);
  await never.aim.heed("把蓝鲸记账本全屏");
  assert.equal(await never.aim.check("click", { app: CALC_ID, element: 3 }), null);
});

test("warming up reads the running and the installed apps side by side", async (t) => {
  const { apps } = cold(t, { cached: false, runningMs: 400, installed: async () => { await sleep(400); return INSTALLED; } });
  const t0 = Date.now();
  await apps.warm();
  assert.equal(apps.ready, true);
  assert.ok(Date.now() - t0 < 750);
});

test("new shortcuts are no Start menu: a list that could not be read stays unread", async () => {
  const apps = new AppInventory({ os: "win32", cacheFile: null, running: async () => ({ apps: [], front: null }), installed: async () => { throw new Error("timeout"); }, added: async () => [PAINT] });
  await apps.warm();
  assert.equal(apps.ready, false);
});

test("an empty Start menu answer is a failed read, not a computer without apps", async () => {
  await assert.rejects(installedWin((file, args, opts, cb) => cb(null, '{"apps":[],"pins":[]}')), /gave no apps/);
});
