// The Mac's screens and the windows on them, front first. Reads the window list only: no picture is taken and
// nothing moves or comes to the front. desk.js decides what is told.
import { jxa } from "../osa/pool.js";

const JXA = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
const str = (v) => (v && !v.isNil() ? String(ObjC.unwrap(v) || '') : '');
function run(argv) {
  $.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.date);
  const f = $.NSWorkspace.sharedWorkspace.frontmostApplication, front = f && !f.isNil() ? { id: str(f.bundleIdentifier), name: str(f.localizedName), pid: Number(f.processIdentifier) } : null;
  if (argv[0] === 'front') return JSON.stringify({ front });
  const S = $.NSScreen.screens, H = S.objectAtIndex(0).frame.size.height, screens = [];
  for (let i = 0; i < S.count; i++) { const r = S.objectAtIndex(i).frame; screens.push({ x: r.origin.x, y: H - r.origin.y - r.size.height, width: r.size.width, height: r.size.height, main: i === 0 }); }
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
  const ids = {}, windows = [];
  for (const w of all) {
    const b = w.kCGWindowBounds, pid = w.kCGWindowOwnerPID;
    if (!b || !(w.kCGWindowAlpha > 0.1) || b.Width < 60 || b.Height < 40) continue;
    if (!(pid in ids)) { const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid); ids[pid] = a && !a.isNil() ? { id: str(a.bundleIdentifier), name: str(a.localizedName) } : { id: '', name: w.kCGWindowOwnerName || '' }; }
    windows.push({ app: ids[pid].id, name: ids[pid].name, title: w.kCGWindowName || '', x: b.X, y: b.Y, width: b.Width, height: b.Height, layer: w.kCGWindowLayer });
  }
  return JSON.stringify({ front, screens, windows });
}`;

export const macDesk = async () => JSON.parse(await jxa(JXA, ["all"], { timeout: 4000 }));
export const macFront = async () => JSON.parse(await jxa(JXA, ["front"], { timeout: 2000 })).front;
