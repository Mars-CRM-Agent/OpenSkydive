// OpenSkydive: the instruction is typed into the command bar, as a person gives it (founder 2026-12-25: the
// comparison must show our product, not only its cursor). The bar is summoned with its launcher hotkey, ⌘N starts
// a new task (the bar otherwise follows up on the take before), the instruction is typed and read back by
// accessibility, then Return; t0 is that Return. The run the bar starts is found in /agent/runs by its
// instruction. While it runs the app puts the bar away and shows its own mark and status capsule at the top
// (RunBadge), then the result where the run acted: the recording shows all of it as the app draws it.
// For the take "Start listening when the command bar opens" is off (openskydive://set, put back after), so the bar
// takes typing and no microphone is opened.
// OSD_INPUT=http keeps the earlier route: POST /agent with the planner's provider, the bar closed.
import { OSD, closeOsdBar, hotkey } from "./common.js";
import { focusedIn } from "../lib/ax.js";
import { ENGLISH_INPUT, inputSource, windows } from "../lib/mac.js";
import { applescript, cliclick, jxa, run, sleep, tryRun, until } from "../lib/sh.js";
import { typeLiteral } from "../lib/typing.js";

const BASE = process.env.OPENSKYDIVE_URL || "http://127.0.0.1:18790";
const INPUT = process.env.OSD_INPUT === "http" ? "http" : "bar";
// The app whose bar is driven. A test Mac can run a second copy with the same bundle id (a branch build under
// test), so the bar, its field and the reopen that closes it are found by this copy's path and pid.
const APP = process.env.OSD_APP || "/Applications/OpenSkydive.app";
const BIN = `${APP}/Contents/MacOS/OpenSkydive`;
async function copies() {
  const out = await tryRun("ps", ["-axo", "pid=,command="]);
  return String(out ?? "").split("\n").map((l) => l.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean)
    .filter(([, , c]) => /\/OpenSkydive\.app\/Contents\/MacOS\/OpenSkydive(\s|$)/.test(c))
    .map(([, pid, c]) => ({ pid: Number(pid), mine: c === BIN || c.startsWith(`${BIN} `) }));
}
// Whether the bar shows. The bar, RunBadge and the result card are layer-3 panels of the app of about the same size, and
// accessibility keeps listing the bar after it is ordered out (both seen 2026-12-25), so the bar is the on-screen
// window whose frame was recorded when the hotkey opened it with its field focused; before that, the widest panel.
let barFrame = null;
const panels = async (pid) => (await windows()).filter((w) => w.pid === pid && w.layer === 3);
const same = (a, b) => ["x", "y", "w", "h"].every((k) => Math.abs(a[k] - b[k]) <= 4);
async function barOf(pid) {
  const ps = await panels(pid);
  return barFrame ? ps.some((w) => same(w, barFrame)) : ps.some((w) => w.w >= 500 && w.h >= 80);
}
// Closes the app's ordinary windows (Settings, onboarding, What's New) by their close buttons: one left open by
// an earlier test sat in the recorded region (MBP, 2026-12-25). Returns their titles.
const CLOSE_WINDOWS = `ObjC.import('ApplicationServices');
function run(argv) {
  const app = $.AXUIElementCreateApplication(Number(argv[0]));
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? ObjC.castRefToObject(r[0]) : null; };
  const ws = get(app, "AXWindows"), out = [];
  for (let i = 0; ws && i < ws.count; i++) {
    const w = ws.objectAtIndex(i), sub = get(w, "AXSubrole"), b = get(w, "AXCloseButton");
    if (!sub || ObjC.unwrap(sub) !== "AXStandardWindow" || !b) continue;
    const t = get(w, "AXTitle");
    if (argv[1] === "list") { out.push(t ? ObjC.unwrap(t) : ""); continue; }
    // A sheet left open (Settings' "Add a relay", 2026-12-25) disables the close button: press the first button
    // titled Cancel anywhere in the window (SwiftUI nests it in groups), then close.
    let level = [w], pressed = false;
    for (let d = 0; d < 14 && level.length && !pressed; d++) {
      const next = [];
      for (const el of level) {
        const r = get(el, "AXRole"), tt = get(el, "AXTitle");
        if (r && ObjC.unwrap(r) === "AXButton" && tt && ObjC.unwrap(tt) === "Cancel") {
          pressed = $.AXUIElementPerformAction(el, $("AXPress")) === 0;
          break;
        }
        const ks = get(el, "AXChildren");
        for (let k = 0; ks && k < ks.count; k++) next.push(ks.objectAtIndex(k));
      }
      level = next;
    }
    if (pressed) delay(0.6);
    if ($.AXUIElementPerformAction(b, $("AXPress")) === 0) out.push(t ? ObjC.unwrap(t) : "");
  }
  return JSON.stringify(out);
}`;
const closeWindows = async (pid) => JSON.parse(await jxa(CLOSE_WINDOWS, [String(pid)]));
const standardWindows = async (pid) => JSON.parse(await jxa(CLOSE_WINDOWS, [String(pid), "list"]));
// A Settings window ordered out but alive (an app started with --show settings, MBP 2026-12-25) ignores its close
// button and keeps the app's focus: the hotkey then opens the bar without focusing its field. The settings link
// brings it on screen, where its close button works.
async function closeHiddenSettings(pid) {
  if (!(await standardWindows(pid)).length) return [];
  await run("open", ["-g", "openskydive://settings"]);
  await sleep(1200);
  const closed = await closeWindows(pid);
  await sleep(600);
  // A window still on screen would be in the take (the Settings window with its sheet covered System Settings in
  // a dark-mode take, 2026-12-25): refuse.
  const left = (await windows()).filter((w) => w.pid === pid && w.layer === 0);
  if (left.length) throw new Error(`harness: OpenSkydive windows stayed on screen after closing: ${left.map((w) => `${w.w}x${w.h}`).join(", ")}`);
  return closed;
}
// The menu-bar item's "Open Command Bar" toggles the bar too. The app ignores a reopen event while its Settings or
// onboarding window shows (AppDelegate applicationShouldHandleReopen): a bar left open that way on the MBP
// (2026-12-25) closed only through this item.
const TOGGLE_ITEM = `ObjC.import('ApplicationServices');
function run(argv) {
  const app = $.AXUIElementCreateApplication(Number(argv[0]));
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? ObjC.castRefToObject(r[0]) : null; };
  const bar = get(app, "AXExtrasMenuBar"); if (!bar) return "none";
  const it = get(bar, "AXChildren").objectAtIndex(0);
  $.AXUIElementPerformAction(it, $("AXPress"));
  delay(0.5);
  const menu = get(it, "AXChildren").objectAtIndex(0), kids = get(menu, "AXChildren");
  for (let i = 0; i < kids.count; i++) {
    const k = kids.objectAtIndex(i), t = get(k, "AXTitle");
    if (t && /Command Bar|命令栏|命令列/.test(ObjC.unwrap(t))) { $.AXUIElementPerformAction(k, $("AXPress")); return "pressed"; }
  }
  $.AXUIElementPerformAction(menu, $("AXCancel"));
  return "none";
}`;
async function closeBar(pid) {
  for (let i = 0; i < 3 && (await barOf(pid)); i++) {
    await run("open", ["-g", "-a", APP]); // a reopen event toggles the bar, as a Dock click does
    if (await until(async () => !(await barOf(pid)), { timeout: 3000 })) return;
  }
  if (await barOf(pid)) {
    await closeWindows(pid);
    await jxa(TOGGLE_ITEM, [String(pid)]).catch(() => null);
    await until(async () => !(await barOf(pid)), { timeout: 3000 });
  }
  if (await barOf(pid)) throw new Error(`OpenSkydive bar did not close (${await scene(pid)})`);
}

async function api(path, body) {
  const res = await fetch(BASE + path, body === undefined ? {} : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`OpenSkydive ${path}: ${res.status} ${j.error ?? ""}`);
  return j;
}
const runs = async () => (await api("/agent/runs", {})).runs ?? [];
const setting = (key, value) => run("open", ["-g", `openskydive://set?${key}=${value}`]);
// Puts the keyboard focus in the bar's field. The hotkey normally does; with a Settings window ordered out but alive,
// focus stayed on the bar window (MBP 2026-12-25), so the field is focused through accessibility, as a click would.
const FOCUS_FIELD = `ObjC.import('ApplicationServices');
function run(argv) {
  const app = $.AXUIElementCreateApplication(Number(argv[0]));
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? ObjC.castRefToObject(r[0]) : null; };
  const str = (el, n) => { const v = get(el, n); try { return v ? ObjC.unwrap(v) : ""; } catch (e) { return ""; } };
  const ws = get(app, "AXWindows");
  for (let i = 0; ws && i < ws.count; i++) {
    const w = ws.objectAtIndex(i);
    if (str(w, "AXSubrole") !== "AXSystemDialog") continue;
    let level = [w];
    for (let d = 0; d < 10 && level.length; d++) {
      const next = [];
      for (const el of level) {
        if (str(el, "AXRole") === "AXTextField") {
          $.AXUIElementSetAttributeValue(w, $("AXMain"), $.kCFBooleanTrue);
          return $.AXUIElementSetAttributeValue(el, $("AXFocused"), $.kCFBooleanTrue) === 0 ? "focused" : "refused";
        }
        const kids = get(el, "AXChildren");
        for (let k = 0; kids && k < kids.count; k++) next.push(kids.objectAtIndex(k));
      }
      level = next;
    }
  }
  return "none";
}`;
// What the app shows and where its focus is, for a refusal's message.
async function scene(pid) {
  const ps = (await windows()).filter((w) => w.pid === pid).map((w) => `L${w.layer} ${w.x},${w.y} ${w.w}x${w.h}`);
  const f = await focused(pid);
  const front = (await tryRun("lsappinfo", ["info", "-only", "name", "front"])).trim();
  return `windows [${ps.join("; ")}], bar ${JSON.stringify(barFrame)}, focus ${f?.role ?? "?"} "${f?.placeholder ?? ""}", front ${front}`;
}
const isField = (f) => f && /text/i.test(f.role ?? "");
const focused = (pid) => focusedIn(String(pid)).catch(() => null);
const fieldValue = async (pid) => (await focused(pid))?.value ?? null;
// Empties the bar's field: select all and delete, sent to the key panel (the bar).
const clearField = () => applescript('tell application "System Events"\nkeystroke "a" using command down\nkey code 51\nend tell');

export default {
  id: "osd",
  name: "OpenSkydive",
  keep: [OSD],

  async info() {
    const health = await api("/health");
    const d = await api("/agent/decider");
    const p = d.providers?.find((x) => x.name === d.provider);
    return { version: health.version, model: p ? `${p.model}${p.level ? ` (${p.level})` : ""}` : d.provider, provider: d.provider,
      note: INPUT === "bar" ? "typed into the command bar" : "POST /agent, command bar closed" };
  },

  async arm() {
    if (INPUT !== "bar") return;
    // The user's value; absent means the default (on).
    const all = await copies();
    const mine = all.find((c) => c.mine);
    if (!mine) throw new Error(`harness: ${APP} is not running`);
    // Another copy draws its own bar, badge and cursors into the frame and may hold the same hotkey.
    const others = all.filter((c) => !c.mine);
    if (others.length) throw new Error(`harness: another OpenSkydive copy is running (pid ${others.map((c) => c.pid).join(", ")})`);
    this.pid = mine.pid;
    const closed = [...(await closeWindows(mine.pid)), ...(await closeHiddenSettings(mine.pid))];
    if (closed.length) console.error(`osd: closed OpenSkydive windows left open: ${closed.join(", ")}`);
    this.listen = await tryRun("defaults", ["read", OSD, "listenOnOpen"]);
    await setting("listenOnOpen", "false");
    await sleep(500);
    await closeBar(this.pid);
  },

  async start(instruction, { submit = true } = {}) {
    if (INPUT === "http") return this.startHttp(instruction, { submit });
    const before = new Set((await runs()).map((r) => r.run_id));
    const pid = this.pid;
    const shown = (await panels(pid)).map((w) => `${w.x},${w.y},${w.w},${w.h}`);
    const opened = async () => (await panels(pid)).find((w) => w.w >= 500 && w.h >= 80 && !shown.includes(`${w.x},${w.y},${w.w},${w.h}`));
    let focus = null;
    barFrame = null;
    for (let i = 0; i < 2 && !isField(focus); i++) {
      if (!(await barOf(pid))) await hotkey(49, ["control"]);
      const w = await until(opened, { timeout: 4000 });
      if (!w) continue;
      barFrame = { x: w.x, y: w.y, w: w.w, h: w.h };
      focus = await until(async () => { const f = await focused(pid); return isField(f) ? f : null; }, { timeout: 3000 });
      if (!isField(focus)) {
        const how = (await jxa(FOCUS_FIELD, [String(pid)]).catch((e) => e.message)).trim();
        console.error(`osd: bar open without field focus; accessibility focus: ${how}`);
        focus = await until(async () => { const f = await focused(pid); return isField(f) ? f : null; }, { timeout: 2000 });
      }
    }
    if (!isField(focus)) throw new Error(`OpenSkydive's command bar did not open with its field focused (${await scene(pid)})`);
    await cliclick("ku:ctrl");
    // ⌃Space is also macOS's "select the previous input source": it can switch to an input method, which would
    // rewrite the typed words (seen on the MBP 2026-12-25: WeType turned ", " into "，"). The take's restore puts the
    // user's input source back.
    await inputSource(ENGLISH_INPUT);
    await sleep(300);
    // ⌘N: a new task, not a follow-up on the take before ("Continuing the last task · ⌘N for a new one").
    await applescript('tell application "System Events" to keystroke "n" using command down');
    await sleep(600);
    let typed = false;
    for (let i = 0; i < 3 && !typed; i++) {
      if (i || (await fieldValue(pid))) await clearField();
      await typeLiteral(instruction);
      typed = Boolean(await until(async () => (await fieldValue(pid)) === instruction, { timeout: 3000 }));
    }
    if (!typed) throw new Error(`typed text not in OpenSkydive's bar: ${String(await fieldValue(pid)).slice(0, 120)}`);
    if (!submit) {
      await clearField();
      await closeBar(pid);
      return null;
    }
    // Let the typed line show for a moment, as a person would glance at it before Return.
    await sleep(700);
    const t0 = Date.now();
    await applescript('tell application "System Events" to key code 36');
    const mine = await until(async () => (await runs()).find((r) => !before.has(r.run_id) && r.instruction === instruction), { timeout: 8000, every: 150 });
    if (!mine) throw new Error("OpenSkydive's bar did not start a run on Return");
    this.runId = mine.run_id;
    this.extra = { osd_input: "bar" };
    return t0;
  },

  // The earlier route: the built-in planner by name (without it a run is handed to an attached MCP agent,
  // src/agent/channel.js delegates()); t0 is the moment the request is sent.
  async startHttp(instruction, { submit }) {
    if (!submit) return null;
    const provider = (await api("/agent/decider")).provider;
    const t0 = Date.now();
    this.runId = (await api("/agent", { instruction, thread: "new", provider })).run_id;
    this.extra = { osd_input: "http" };
    return t0;
  },

  // Waits for the run to end by itself (at most ms); returns how long that took, or null.
  async settle(ms) {
    if (INPUT !== "bar") return null;
    const from = Date.now();
    const done = await until(async () => (await this.status()).state === "done", { timeout: ms, every: 250 });
    return done ? Date.now() - from : null;
  },

  // "done" once the run has a result, with its text; "running" before.
  async status() {
    const r = (await runs()).find((x) => x.run_id === this.runId);
    return r?.result ? { state: "done", text: r.result.text ?? "" } : { state: "running" };
  },

  async stop() {
    if (this.runId) await api("/agent/stop", { run_id: this.runId }).catch(() => null);
  },

  async disarm() {
    if (INPUT !== "bar") return closeOsdBar();
    if (this.pid) await closeBar(this.pid);
    if (this.listen === undefined) return;
    await setting("listenOnOpen", this.listen === "0" ? "false" : "true");
    await sleep(500);
    if (this.listen === null) await tryRun("defaults", ["delete", OSD, "listenOnOpen"]);
  },
};

// For a person or script tidying up after a crashed take.
export { barOf as barOpen, closeBar };
