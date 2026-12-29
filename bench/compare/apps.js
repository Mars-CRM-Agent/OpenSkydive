// App lifecycle for the comparison tasks: open in the background (`open -g`), wait for a window,
// quit only what the harness itself started. Nothing here activates an app.
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { applescript, asq, axDump, jxa } from "./osa.js";

// Bundle IDs launched by this process when they were not running beforehand.
const startedByHarness = new Set();

export function markStarted(bundleId, wasRunning) {
  if (!wasRunning) startedByHarness.add(bundleId);
}

export function startedApps() {
  return [...startedByHarness];
}

export function clearStarted(bundleId) {
  if (bundleId) startedByHarness.delete(bundleId);
  else startedByHarness.clear();
}

// The tasks' files live in a folder of their own, not in $TMPDIR: with a Finder window open inside it,
// Finder also synchronizes a $TMPDIR that can hold tens of thousands of entries, which stalls its
// Apple events and Accessibility reads and fails Finder tasks for every tool.
export const SCRATCH = join(homedir(), "Library", "Caches", "openskydive-bench", "compare");
mkdirSync(SCRATCH, { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function run(cmd, args, timeoutMs = 20000) {
  return new Promise((ok, fail) => execFile(cmd, args, { timeout: timeoutMs }, (e, out) => (e ? fail(e) : ok(out.trim()))));
}

export async function isRunning(bundleId) {
  try { return (await run("lsappinfo", ["info", "-only", "pid", "-app", bundleId])).includes("pid"); } catch { return false; }
}

// Poll fn until it returns a truthy value or timeoutMs passes; resolves to the last value.
export async function until(fn, timeoutMs = 4000, everyMs = 150) {
  const end = Date.now() + timeoutMs;
  let v;
  for (;;) {
    try { v = await fn(); } catch { v = null; }
    if (v || Date.now() > end) return v;
    await sleep(everyMs);
  }
}

// `open -g` (never activates) with optional arguments, then wait for an AX window of the app.
// If the app was not running before and fails to show a window, quit it before throwing.
export async function openBackground(bundleId, args = [], timeoutMs = 15000) {
  const was = await isRunning(bundleId);
  markStarted(bundleId, was);
  try {
    await run("open", ["-g", "-b", bundleId, ...args]);
    const ok = await until(async () => (await axDump(bundleId, 1)).length > 0, timeoutMs, 300);
    if (!ok) throw new Error(`skip: ${bundleId} has no window on the current Space (AX lists none)`);
  } catch (e) {
    await quitIfStarted(bundleId, was);
    throw e;
  }
}

const TERMINATE_JXA = `ObjC.import('AppKit');
function run(argv) {
  const [id, force] = argv;
  const list = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(id);
  for (let i = 0; i < list.count; i++) {
    const app = list.objectAtIndex(i);
    if (force === "1") app.forceTerminate();
    else app.terminate();
  }
  return String(list.count);
}`;

// Terminate an app via NSRunningApplication without activating it.
export async function terminateBackground(bundleId, force = false) {
  try { await jxa(TERMINATE_JXA, [bundleId, force ? "1" : "0"], 5000); } catch { /* already gone */ }
}

// Quit an app without activating it, unless it was running before the harness began.
// Checks isRunning first so AppleScript never launches an app that is not running; falls back
// to NSRunningApplication.terminate() / forceTerminate() if AppleScript quit leaves it alive.
export async function quitIfStarted(bundleId, wasRunning, opts = {}) {
  if (wasRunning) return false;
  const check = opts.isRunning ?? isRunning;
  const quitAs = opts.applescript ?? ((id) => applescript(`tell application id ${asq(id)} to quit`, 5000));
  const terminate = opts.terminate ?? terminateBackground;
  const wait = opts.until ?? until;
  const graceMs = opts.graceMs ?? 3000;
  const termMs = opts.termMs ?? 2000;
  if (!(await check(bundleId))) { startedByHarness.delete(bundleId); return false; }
  try { await quitAs(bundleId); } catch { /* fall through to check + terminate */ }
  const goneAfterQuit = await wait(async () => !(await check(bundleId)), graceMs, 150);
  if (!goneAfterQuit) {
    await terminate(bundleId, false);
    const goneAfterTerm = await wait(async () => !(await check(bundleId)), termMs, 150);
    if (!goneAfterTerm) {
      await terminate(bundleId, true);
      await wait(async () => !(await check(bundleId)), 1000, 150);
    }
  }
  startedByHarness.delete(bundleId);
  return true;
}

// The first element of the dump that matches pred, or null.
export async function axFind(bundleId, pred, max) {
  return (await axDump(bundleId, max)).find(pred) ?? null;
}
