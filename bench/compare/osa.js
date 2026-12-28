// osascript helpers for the comparison harness. Every readback runs in the harness's own pool of
// resident osascript workers (src/osa/pool.js createPool()), never through the executor under test,
// so a task's success never rests on the executor's own "ok". The pool is a separate instance from
// the one the in-process executors use: a readback never waits behind, or shares a worker with, the
// executor's own scripts. One osascript process per readback used to be a new WindowServer client
// each, about 1,000 per bench run, and each left a dead-name port in WindowServer until logout.
// The output is the script's result text exactly (trim: false), as osascript printed it less its
// final newline, so leading or trailing spaces in a readback still count.
// None of these activate an app: AppleScript commands go to the app as Apple events, and the JXA
// Accessibility walk only reads attributes (or presses an element when a cleanup asks for it).
import { createPool } from "../../src/osa/pool.js";
import { selfInput } from "../../src/self-input.js";

const pool = createPool();

// OSD_BENCH_OSA=spawn runs each call in its own osascript process (osa-spawn.js), as this harness did
// before the pool. Only the control run of compare-video/step-loop.js sets it, to show that the
// measurement sees that leak; take.js refuses to start with it.
export const SPAWN_EACH = process.env.OSD_BENCH_OSA === "spawn";
const each = SPAWN_EACH ? await import("./osa-spawn.js") : null;

function osa(src, opts) {
  return (each ? each.spawnOsa(src, opts) : pool.osa(src, { ...opts, trim: false })).catch((e) => {
    throw new Error(`osascript: ${String(e.message).trim().slice(0, 400)}`);
  });
}

// How many osascript processes this harness started: the pool's workers, or one per call with SPAWN_EACH.
export const osaStarted = () => (each ? each.spawnStarted() : pool.stats().started);

// A System Events `keystroke` / `key code` posts synthetic key events; in a test VM about half of
// them reset the HID idle time. Each one is entered in the own-input record (src/self-input.js) so
// the presence gate does not take it for a person.
export const postsKeys = (src) => /System Events/.test(src) && /\b(keystroke|key code|key down|key up)\b/.test(src);
export const applescript = (src, timeoutMs = 15000) => postsKeys(src)
  ? selfInput("system-events", () => osa(src, { lang: "as", timeout: timeoutMs }))
  : osa(src, { lang: "as", timeout: timeoutMs });

export const jxa = (src, argv = [], timeoutMs = 15000) => osa(src, { lang: "js", argv, timeout: timeoutMs });

// AppleScript string literal.
export const asq = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

const AX_DUMP = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const [want, maxN] = [argv[0], Number(argv[1] || 2500)];
  let pid = 0;
  const byId = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(want);
  if (byId.count > 0) pid = byId.objectAtIndex(0).processIdentifier;
  if (!pid) return "[]";
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };
  const str = (el, n) => { const v = get(el, n); if (!v) return undefined; const u = ObjC.unwrap(ObjC.castRefToObject(v));
    return typeof u === "string" ? u : typeof u === "number" || typeof u === "boolean" ? String(u) : undefined; };
  const nums = (el, n) => { const v = get(el, n); if (!v) return undefined;
    return (ObjC.unwrap(ObjC.castRefToObject(v).description).match(/-?\\d+(\\.\\d+)?/g) || []).slice(-2).map(Number); };
  const wins = get($.AXUIElementCreateApplication(pid), "AXWindows"); if (!wins) return "[]";
  const W = ObjC.castRefToObject(wins); const out = []; const stack = [];
  for (let i = W.count - 1; i >= 0; i--) stack.push([W.objectAtIndex(i), 0, i]);
  while (stack.length && out.length < maxN) {
    const [el, d, w] = stack.pop();
    out.push({ w, d, role: str(el, "AXRole"), sub: str(el, "AXSubrole"), title: str(el, "AXTitle"), desc: str(el, "AXDescription"),
      id: str(el, "AXIdentifier"), value: str(el, "AXValue"), pos: nums(el, "AXPosition"), size: nums(el, "AXSize"),
      orient: str(el, "AXOrientation") });
    const k = get(el, "AXChildren"); if (!k || d > 25) continue;
    const K = ObjC.castRefToObject(k); for (let i = K.count - 1; i >= 0; i--) stack.push([K.objectAtIndex(i), d + 1, w]);
  }
  return JSON.stringify(out);
}`;

// Flat list of the app's window elements (depth-first, window index w, depth d) with role,
// subrole, title, description, identifier, value, position and size in global screen points.
// An app that is busy answers AXWindows with an error now and then: an empty dump is retried twice.
export async function axDump(bundleId, max = 2500, timeoutMs = 20000) {
  for (let i = 0; ; i++) {
    const list = JSON.parse(await jxa(AX_DUMP, [bundleId, String(max)], timeoutMs));
    if (list.length || i >= 2) return list;
    await new Promise((r) => setTimeout(r, 250));
  }
}


// Only the scroll bars: the same walk as AX_DUMP, but never into a list's rows. A dump of a Finder
// list window (1,700+ elements) takes 5 s and more, longer than the time a task's readback has.
const AX_BAR = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const byId = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  if (!byId.count) return "";
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };
  const str = (el, n) => { const v = get(el, n); if (!v) return undefined; const u = ObjC.unwrap(ObjC.castRefToObject(v));
    return typeof u === "string" || typeof u === "number" ? String(u) : undefined; };
  const wins = get($.AXUIElementCreateApplication(byId.objectAtIndex(0).processIdentifier), "AXWindows"); if (!wins) return "";
  const W = ObjC.castRefToObject(wins); if (!W.count) return "";
  const stack = [[W.objectAtIndex(0), 0]]; let value = "";
  while (stack.length) {
    const [el, d] = stack.pop();
    const role = str(el, "AXRole");
    if (role === "AXScrollBar" && str(el, "AXOrientation") === "AXVerticalOrientation") value = str(el, "AXValue") ?? "";
    if (/^AX(Outline|Table|List|Browser|ScrollBar)$/.test(role) || d > 25) continue;
    const k = get(el, "AXChildren"); if (!k) continue;
    const K = ObjC.castRefToObject(k); for (let i = K.count - 1; i >= 0; i--) stack.push([K.objectAtIndex(i), d + 1]);
  }
  return value;
}`;

// Value (0..1) of the last vertical scroll bar in the app's first window; NaN when it has none yet.
export async function axVerticalBar(bundleId, timeoutMs = 20000) {
  const v = await jxa(AX_BAR, [bundleId], timeoutMs);
  return v === "" ? NaN : Number(v);
}
