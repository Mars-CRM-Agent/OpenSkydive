// Bring a Mac app's window in front and read back what the system shows. `open` alone is not enough: it answers
// before the app is in front, keeps a minimized window in the Dock when another window is open, and is refused at
// times while another app is active. So the app is unhidden, a minimized window comes back when no other is up,
// its window is raised, and the front app is read until it is this one.
import { jxa } from "../osa/pool.js";

// "raise" (argv[1] = bundle id) unhides, unminimizes and raises; "full" and "unfull" set full screen; "state" only reads. All answer
// {running, front, frontId, frontName, hidden, windows, minimized, onscreen, full}.
const JXA = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
const str = (v) => (v && !v.isNil() ? String(ObjC.unwrap(v) || '') : '');
function attr(el, name) { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(name), r) === 0 ? r[0] : null; }
const yes = (v) => { try { return v ? Boolean(ObjC.unwrap(ObjC.castRefToObject(v))) : false; } catch (e) { return false; } };
function run(argv) {
  $.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.date);
  const mode = argv[0], want = argv[1].toLowerCase(), all = $.NSWorkspace.sharedWorkspace.runningApplications; let app = null;
  for (let i = 0; i < all.count; i++) { const a = all.objectAtIndex(i); if (str(a.bundleIdentifier).toLowerCase() === want && (!app || Number(a.activationPolicy) === 0)) app = a; }
  const f = $.NSWorkspace.sharedWorkspace.frontmostApplication, frontId = f && !f.isNil() ? str(f.bundleIdentifier) : '', frontName = f && !f.isNil() ? str(f.localizedName) : '';
  if (!app) return JSON.stringify({ running: false, front: false, frontId, frontName });
  const pid = app.processIdentifier, ax = $.AXUIElementCreateApplication(pid);
  $.AXUIElementSetMessagingTimeout(ax, 1.0);
  const list = attr(ax, 'AXWindows'), wins = [];
  if (list) { const W = ObjC.castRefToObject(list); for (let i = 0; i < W.count; i++) { const w = W.objectAtIndex(i); wins.push({ w, min: yes(attr(w, 'AXMinimized')), full: yes(attr(w, 'AXFullScreen')) }); } }
  if (mode === 'raise') {
    if (Boolean(app.hidden)) app.unhide;
    if (wins.length && wins.every((x) => x.min)) { $.AXUIElementSetAttributeValue(wins[0].w, $('AXMinimized'), $.kCFBooleanFalse); wins[0].min = false; }
    $.AXUIElementSetAttributeValue(ax, $('AXFrontmost'), $.kCFBooleanTrue);
    const top = wins.find((x) => !x.min); if (top) $.AXUIElementPerformAction(top.w, $('AXRaise'));
    app.activateWithOptions(3);
  }
  if (mode === 'unfull') for (const x of wins) if (x.full) $.AXUIElementSetAttributeValue(x.w, $('AXFullScreen'), $.kCFBooleanFalse);
  let set;
  if (mode === 'full') {
    const top = wins.find((x) => !x.min);
    if (top && !top.full) set = Number($.AXUIElementSetAttributeValue(top.w, $('AXFullScreen'), $.kCFBooleanTrue));
    if (set) { const b = attr(top.w, 'AXFullScreenButton'); set = b ? 'button ' + Number($.AXUIElementPerformAction(b, $('AXPress'))) : 'refused ' + set; } // the window's own green button
  }
  const cg = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
  const onscreen = cg.filter((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === 0 && w.kCGWindowAlpha > 0 && w.kCGWindowBounds.Width > 60 && w.kCGWindowBounds.Height > 60).length;
  return JSON.stringify({ running: true, front: frontId.toLowerCase() === want, frontId, frontName, hidden: Boolean(app.hidden), windows: wins.length, minimized: wins.filter((x) => x.min).length, onscreen, full: wins.some((x) => x.full), set });
}`;

const call = async (mode, id) => JSON.parse(await jxa(JXA, [mode, id], { timeout: 6000 }));
export const macState = (id) => call("state", id);
export const macRaise = (id) => call("raise", id);
/** Put the app's top window into full screen: the state says later whether it is, `set` what the window answered (0: taken). */
export const macFullScreen = (id) => call("full", id);
/** Take every window of the app out of full screen; answers whether one was and none is now. */
export async function macLeaveFull(id, { ask = call, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  if (!(await ask("state", id)).full) return false;
  await ask("unfull", id);
  for (let i = 0; i < 25; i++) { await sleep(100); if (!(await ask("state", id)).full) return true; }
  return false;
}
