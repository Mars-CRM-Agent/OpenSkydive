// Shared helpers for the ten video-comparison scenarios. Every readback runs in its own process
// (osascript, sqlite3, unzip, the file system), never through a tool under test, so a pass never
// rests on a tool's own "done".
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { platform } from "../../../src/platform/index.js";
import { selfInput } from "../../../src/self-input.js";
import { isRunning, until } from "../../compare/apps.js";
import { applescript, jxa } from "../../compare/osa.js";
export { applescript, asq, axDump, jxa } from "../../compare/osa.js";
export { isRunning, sleep, until } from "../../compare/apps.js";

// The folder every scenario works in; tools are told about it by name ("osd-compare on the Desktop").
export const ROOT = join(homedir(), "Desktop", "osd-compare");
export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const STATE = join(platform.stateDir(), "compare-video");

export function ensureRoot() { mkdirSync(ROOT, { recursive: true }); return ROOT; }

// Run a program; resolves to trimmed stdout. Rejects with stderr on a non-zero exit. cliclick posts
// synthetic input, so it is entered in the own-input record (src/self-input.js).
export function sh(cmd, args = [], opts = {}) {
  return cmd === "cliclick" ? selfInput("cliclick", () => exec(cmd, args, opts)) : exec(cmd, args, opts);
}
function exec(cmd, args, { timeoutMs = 30000, input } = {}) {
  return new Promise((ok, fail) => {
    const child = execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 64 << 20 }, (e, out, err) => {
      if (e) return fail(new Error(`${cmd}: ${(err || e.message).trim().slice(0, 400)}`));
      ok(out.trim());
    });
    if (input !== undefined) child.stdin.end(input);
  });
}

// Per-scenario state kept between the separate `setup` and `reset` processes of run.js.
export function saveState(id, value) {
  mkdirSync(STATE, { recursive: true });
  writeFileSync(join(STATE, `${id}.json`), JSON.stringify(value, null, 2));
}
export function loadState(id) {
  try { return JSON.parse(readFileSync(join(STATE, `${id}.json`), "utf8")); } catch { return null; }
}
export function clearState(id) { rmSync(join(STATE, `${id}.json`), { force: true }); }

// The bundle id of the frontmost app (Launch Services; no activation).
export async function frontApp() {
  const asn = await sh("lsappinfo", ["front"]);
  const info = await sh("lsappinfo", ["info", "-only", "bundleid", asn]);
  return info.match(/="([^"]+)"/)?.[1] ?? null;
}

// Runs fn with the app in front and puts the previous front app back afterwards. Only resets and
// reference solutions use this, for the rare step no Apple event or AX action can do.
// app is a bundle id, or an absolute .app path where several copies share one bundle id.
export async function focusTake(app, fn) {
  const before = await frontApp().catch(() => null);
  await sh("open", app.startsWith("/") ? ["-a", app] : ["-b", app]);
  await new Promise((r) => setTimeout(r, 900));
  try { return await fn(); } finally {
    if (before && before !== app) await sh("open", ["-b", before]).catch(() => {});
  }
}

export const pass = (detail) => ({ pass: true, detail });
export const fail = (detail) => ({ pass: false, detail });

// Tomorrow's date at h:00 local time.
export function tomorrowAt(h) {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(h, 0, 0, 0);
  return d;
}

// Quit an app by Apple event only when the scenario's setup found it not running.
export async function quitIfNew(bundleId, wasRunning) {
  if (wasRunning) return;
  await applescript(`tell application id "${bundleId}" to quit`).catch(() => {});
}

const AX_PRESS = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const [bundle, want, winTitle] = argv;
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundle);
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };
  const str = (el, n) => { const v = get(el, n); if (!v) return ""; const u = ObjC.unwrap(ObjC.castRefToObject(v)); return typeof u === "string" ? u : ""; };
  for (let a = 0; a < apps.count; a++) {
    const w = get($.AXUIElementCreateApplication(apps.objectAtIndex(a).processIdentifier), "AXWindows"); if (!w) continue;
    const W = ObjC.castRefToObject(w);
    for (let i = 0; i < W.count; i++) {
      if (winTitle && str(W.objectAtIndex(i), "AXTitle") !== winTitle) continue;
      const stack = [W.objectAtIndex(i)];
      while (stack.length) {
        const el = stack.pop();
        if (str(el, "AXRole") === "AXButton" && (str(el, "AXDescription") === want || str(el, "AXTitle") === want))
          return String($.AXUIElementPerformAction(el, $("AXPress")) === 0);
        const k = get(el, "AXChildren"); if (!k) continue; const K = ObjC.castRefToObject(k);
        for (let j = 0; j < K.count; j++) stack.push(K.objectAtIndex(j));
      }
    }
  }
  return "false";
}`;

// Presses the first AX button named `name` in the app's windows (optionally one window by title).
// AXPress needs no focus; resolves true when a button was found and pressed.
export async function axPress(bundleId, name, windowTitle = "") {
  return (await jxa(AX_PRESS, [bundleId, name, windowTitle], 20000)) === "true";
}

// Closes every document of the app named `name` without saving and waits until none is left.
// Throws when one stays open (a busy app, a modal sheet): the caller must then not copy a fixture
// over that file, since replacing a file an app still holds open makes it raise "could not be
// autosaved. The file has been changed by another application" (Keynote, 2026-12-21 on the MBP).
export async function closeDocConfirmed(bundleId, name, timeoutMs = 15000) {
  if (!(await isRunning(bundleId))) return;
  const sel = `(every document whose name is ${JSON.stringify(name)})`;
  await applescript(`tell application id "${bundleId}" to close ${sel} saving no`).catch(() => {});
  const gone = await until(() => applescript(`tell application id "${bundleId}" to count ${sel}`).then((v) => v === "0", () => false), timeoutMs, 400);
  if (!gone) throw new Error(`${name} is still open in ${bundleId}; not replacing its file`);
}
