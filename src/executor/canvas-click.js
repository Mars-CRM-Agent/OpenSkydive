// A coordinate click on a canvas that ignores background clicks (macOS). Some document canvases
// (slides, pages) select an object only on a click in the key window: a click posted to the app in
// the background reaches it and changes nothing, and the object is not in the AX tree, so no
// element click exists either. Measured on a slide with a chart (2026-12-18): the background click
// left the format sidebar on the slide; the same click with the app in front selected the chart,
// and the selection stayed after the previous app came back.
// So a plain click (at [x, y], or on an element index, aimed at its centre) goes to the app in the
// background first; when the window's pixels have not changed after a short wait and the point is
// on no control, it is sent once more with the app briefly in front (front-input.js FrontSession), holding the host-wide desk, and the previous front app and
// the pointer come back. A click on a control, text or web content, or one that changed anything on
// screen, is never sent twice.
import { execFile } from "node:child_process";
import { holdDesk, DESK_DIR } from "../desk.js";
import { holderOf } from "../live-queue.js";
import { resolveApp } from "./app-id.js";
import { FrontSession } from "./front-input.js";
import { toScreen } from "./window.js";

const POLLS = 4; // hash reads after the background click
const GAP_MS = 175;

// AX roles as an AX dump line names them ("12 button Continue", "18 checkbox Title"): the dump-side
// names of the NOT_CANVAS roles below.
const CONTROL_LINE = /^(button|menu button|pop ?up button|pop-up button|checkbox|check box|radio button|disclosure triangle|incrementor|slider|scroll bar|splitter|color well|combo box|text field|search field|text area|text|link|row|cell|outline|table|list|menu|menu bar|menu item|menu bar item|toolbar|tab group|tab|sheet)\b/i;
// Whether the element `index` of an AX dump is a control (never clicked twice, see notCanvas).
export function isControl(dump, index) {
  if (typeof dump !== "string" || !Number.isInteger(index)) return false;
  const line = dump.split("\n").find((l) => l.trimStart().startsWith(`${index} `));
  return !!line && CONTROL_LINE.test(line.trimStart().slice(String(index).length + 1));
}

// Roles a second click must never reach: a control acts twice, text moves its caret or selection,
// and web content runs its own handlers.
export const NOT_CANVAS = /^AX(Button|MenuButton|PopUpButton|CheckBox|RadioButton|DisclosureTriangle|Incrementor|Slider|ScrollBar|Splitter|ColorWell|ComboBox|TextField|SearchField|TextArea|StaticText|Link|WebArea|Row|Cell|Outline|Table|List|Menu|MenuBar|MenuItem|MenuBarItem|Toolbar|TabGroup|Tab|SheetWindow|Sheet)$/;

// argv: app (bundle id or name), JSON [x, y] in global screen points. The element of that app at
// the point (the app's own hit test, so another app's window over it does not answer), its
// ancestors' roles and its own actions; null when the app is not running or has nothing there.
const JXA = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const want = argv[0].toLowerCase(); const p = JSON.parse(argv[1]);
  const all = $.NSWorkspace.sharedWorkspace.runningApplications; let pid = 0;
  for (let i = 0; i < all.count; i++) { const a = all.objectAtIndex(i); if ((ObjC.unwrap(a.bundleIdentifier) || '').toLowerCase() === want || (ObjC.unwrap(a.localizedName) || '').toLowerCase() === want) { pid = a.processIdentifier; break; } }
  if (!pid) return 'null';
  const attr = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };
  const role = (el) => { const v = attr(el, 'AXRole'); const u = v ? ObjC.unwrap(ObjC.castRefToObject(v)) : ''; return typeof u === 'string' ? u : ''; };
  const bool = (el, n) => { const v = attr(el, n); if (!v) return null; const o = ObjC.unwrap(ObjC.castRefToObject(v)); return typeof o === 'boolean' ? o : (typeof o === 'number' ? o !== 0 : null); };
  const inBox = (el) => {
    const pv = attr(el, 'AXPosition'), sv = attr(el, 'AXSize'); if (!pv || !sv) return false;
    const pm = ObjC.unwrap(ObjC.castRefToObject(pv).description).match(/x:([\\d.-]+)\\s+y:([\\d.-]+)/);
    const sm = ObjC.unwrap(ObjC.castRefToObject(sv).description).match(/w:([\\d.-]+)\\s+h:([\\d.-]+)/);
    if (!pm || !sm) return false;
    const x = +pm[1], y = +pm[2], w = +sm[1], h = +sm[2];
    return p[0] >= x && p[0] <= x + w && p[1] >= y && p[1] <= y + h;
  };
  const r = Ref();
  if ($.AXUIElementCopyElementAtPosition($.AXUIElementCreateApplication(pid), p[0], p[1], r) !== 0) return 'null';
  const a = Ref(); const actions = $.AXUIElementCopyActionNames(r[0], a) === 0 ? (ObjC.deepUnwrap(ObjC.castRefToObject(a[0])) || []) : [];
  const roles = []; let el = r[0];
  for (let d = 0; el && d < 12; d++) { roles.push(role(el)); const up = attr(el, 'AXParent'); el = up ? ObjC.castRefToObject(up) : null; }
  // A toolbar or inline text field that ignored a background click stays unfocused; AppKit's hit
  // test on a toolbar item stops at its AXGroup container, whose child AXTextField covers the point.
  let unfocusedField = roles[0] === 'AXTextField' && bool(r[0], 'AXFocused') === false;
  if (!unfocusedField && roles[0] === 'AXGroup' && !actions.includes('AXPress')) {
    const ch = attr(r[0], 'AXChildren');
    if (ch) {
      const arr = ObjC.castRefToObject(ch);
      for (let i = 0; i < arr.count; i++) {
        const c = arr.objectAtIndex(i);
        if (role(c) === 'AXTextField' && bool(c, 'AXFocused') === false && inBox(c)) { unfocusedField = true; break; }
      }
    }
  }
  return JSON.stringify({ roles, actions, unfocusedField });
}`;

export async function hitAt(app, point) {
  const target = await resolveApp(app);
  return new Promise((ok) => execFile("osascript", ["-l", "JavaScript", "-e", JXA, String(target), JSON.stringify(point)], { timeout: 5000 },
    (e, out) => { try { ok(e ? null : JSON.parse(out.trim())); } catch { ok(null); } }));
}

// A hit that names only the menu bar itself for a point inside the app's own window is a miss of the
// app's hit test, not the menu bar: a view the app does not expose (a template chooser's grid of
// thumbnails, measured in a spreadsheet app's new-document window 2026-12-18) answers the menu bar.
const BAR_MISS = (hit, pt, win) => hit?.roles?.join() === "AXMenuBar,AXApplication" && !!pt && !!win &&
  pt[0] >= win.x && pt[0] < win.x + win.width && pt[1] >= win.y && pt[1] < win.y + win.height;

// Ancestors where an unfocused text field must not be front-clicked (list-view rename cells,
// menus, sheets, web content).
const NO_FIELD_RESEND = /^AX(WebArea|Menu|MenuBar|MenuItem|MenuBarItem|Sheet|SheetWindow|Row|Cell|Outline|Table|List)$/;

// Why the element at a point is not a canvas, or null when it is one. pt and win (screen points):
// where the click aimed and the window it aimed in.
export function notCanvas(hit, pt, win) {
  if (BAR_MISS(hit, pt, win)) return null;
  if (!hit?.roles?.length) return "nothing of the app's at that point";
  const inWin = hit.roles.at(-1) === "AXApplication" && hit.roles.includes("AXWindow");
  // An inline/toolbar text field whose background click left it unfocused needs a key-window click.
  if (inWin && hit.unfocusedField && !hit.roles.some((r) => NO_FIELD_RESEND.test(r))) return null;
  // An actionless AXButton in content (e.g. a SwiftUI/Catalyst inline parameter token exposing no
  // AXPress or other action) cannot act by AX; when a background click changed nothing, retry once.
  if (inWin && hit.roles[0] === "AXButton" && !(hit.actions?.length) && !hit.roles.slice(1).some((r) => NOT_CANVAS.test(r))) return null;
  const bad = hit.roles.find((r) => NOT_CANVAS.test(r));
  if (bad) return `on ${bad}`;
  if ((hit.actions ?? []).includes("AXPress")) return "on a pressable element";
  if (!inWin) return "not inside one of the app's windows";
  return null;
}

// The desk, unless this process holds it already (a stand-alone Runtime holds it for every request).
async function takeDesk(dir = DESK_DIR) {
  if (holderOf(dir)?.pid === process.pid) return () => {};
  return (await holdDesk("canvas click with the app in front", { dir })).release;
}

// The helper's click reply as NativeExecutor.click's result: "ok", or "clicked; ..." with what it
// saw: another app's window over the point (Windows), the items of the pop-up or menu button's
// menu (read and closed, AXActions+Choose.swift), or the item an option chose.
export function clickNote(r, target) {
  if (r?.covered) return `clicked; ${r.covered}`;
  if (Array.isArray(r?.menu)) return `clicked; nothing is chosen yet: its menu was read and closed again. To choose, call click with element ${target} and option set to one of these items: ${r.menu.map((t) => JSON.stringify(t)).join(", ")}`;
  if (typeof r?.chosen === "string") return `clicked; chose ${JSON.stringify(r.chosen)} from its menu`;
  return "ok";
}

const PLAIN = (o = {}) => !o.button && !o.count && o.holdMs == null && !o.modifiers && o.option == null;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// x: the NativeExecutor (lastSize, windows, hash, reset); send(): the background click. deps
// replace the hit test, the front session, the desk and the timing in tests. Resolves what
// NativeExecutor.click returns: "ok", or a "clicked; ..." note when the app was briefly in front.
// Where an unchanged click aimed: {pt} in screen points and {px} in frame pixels, or null. An
// element index is aimed at its centre (a slide's chart can be listed in the tree as a layout
// item whose AX press does nothing).
async function aim(x, app, target, size, win) {
  if (Array.isArray(target)) return { pt: toScreen(target, size, win), px: target };
  const c = Number.isInteger(target) && x.elementCentre ? await x.elementCentre(app, target).catch(() => null) : null;
  if (!c || !(win.width > 0 && win.height > 0)) return null;
  const px = [(c.point[0] - win.x) * size.width / win.width, (c.point[1] - win.y) * size.height / win.height];
  return px.every((v, i) => v >= 0 && v <= [size.width, size.height][i]) ? { pt: c.point, px } : null;
}

// x: the NativeExecutor (lastSize, windows, hash, reset, elementCentre); send(): the background
// click. deps replace the hit test, the front session, the desk and the timing in tests. Resolves
// what NativeExecutor.click returns: "ok", or a "clicked; ..." note when the app was briefly in front.
export async function canvasClick(x, app, target, opts, send, deps = {}) {
  const d = { hit: hitAt, session: (a, o) => new FrontSession(a, o).start(), desk: takeDesk, polls: POLLS, gapMs: GAP_MS, ...deps };
  rememberClick(x, app, target, opts);
  const size = x.lastSize(app);
  const win = x.windows.get(app);
  if (!PLAIN(opts) || !size || !win?.id || !(Array.isArray(target) || Number.isInteger(target))) return send();
  // An element the last AX read names as a control is never clicked twice (notCanvas below), so the
  // screen hashes that only decide a second click are skipped: they cost 1-2 s a click (2026-12-21).
  if (Number.isInteger(target) && isControl(x.dumps?.get(app), target)) return send();
  const before = await x.hash(app).catch(() => null);
  const r = await send();
  if (before === null || r !== "ok") return r;
  for (let i = 0; i < d.polls; i++) {
    await sleep(d.gapMs);
    if ((await x.hash(app).catch(() => before)) !== before) return r;
  }
  // Nothing changed: only a point on a canvas (no control, text or web content) is clicked again.
  const at = await aim(x, app, target, size, win);
  if (!at?.pt || notCanvas(await d.hit(app, at.pt), at.pt, win)) return r;
  const release = await d.desk();
  try {
    await x.reset(app);
    const s = await d.session(app, { size, window: win });
    try { await s.click(at.px); } finally { await s.end(); }
  } catch (e) {
    return `clicked; the background click changed nothing there, and clicking it again with ${app} in front failed: ${e.message}`;
  } finally { release(); }
  return `clicked; the background click changed nothing there (a canvas), so it was clicked once more with ${app} briefly in front; the previous front app and the pointer were restored. What it selected changes the window's elements: observe again before clicking an element number from an earlier observe. A text field or text entry it opened takes type_text now`;
}

// A named-key chord whose menu item stayed disabled with the app in front (the helper's
// suspected_noop "stayed disabled"): the plain click before it selected the item for the
// accessibility tree only. Photos after a fresh launch kept its sidebar as the first responder,
// so "删除照片" stayed disabled although the grid cell read as selected (2026-12-21). The last
// plain click on that app (two minutes at most) is sent once more with the app briefly in front,
// which makes the selection real, and the key is pressed again.
const lastClicks = new WeakMap(); // NativeExecutor -> Map(app -> {target, at})
const CLICK_MAX_AGE_MS = 120000;

export function rememberClick(x, app, target, opts) {
  if (!PLAIN(opts) || !(Array.isArray(target) || Number.isInteger(target))) return;
  if (!lastClicks.has(x)) lastClicks.set(x, new Map());
  lastClicks.get(x).set(app, { target, at: Date.now() });
}

// r: the helper's reply to the key. Resolves a note when the key was pressed again after the
// front click and chose its item, else null (the key's own result stands).
export async function keyAfterFrontClick(x, app, key, r, deps = {}) {
  const d = { session: (a, o) => new FrontSession(a, o).start(), desk: takeDesk, ...deps };
  if (r?.effect !== "suspected_noop" || !/stayed disabled/.test(r?.evidence ?? "")) return null;
  const last = lastClicks.get(x)?.get(app);
  if (!last || Date.now() - last.at > CLICK_MAX_AGE_MS) return null;
  const size = x.lastSize(app);
  const win = x.windows.get(app);
  const at = size && win?.id ? await aim(x, app, last.target, size, win) : null;
  if (!at?.px) return null;
  const release = await d.desk();
  try {
    await x.reset(app);
    const s = await d.session(app, { size, window: win });
    try { await s.click(at.px); } finally { await s.end(); }
  } catch { return null; } finally { release(); }
  const again = await x.op("key", { app, key });
  return again?.effect === "confirmed" ? `pressed; the first press did nothing (its menu item was disabled), so the selected item was clicked again with ${app} briefly in front and the key pressed once more` : null;
}
