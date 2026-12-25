// The Mac's app in front, read from the system; nothing moves or comes to the front.
import { jxa } from "../osa/pool.js";

const JXA = `ObjC.import('AppKit');
const str = (v) => (v && !v.isNil() ? String(ObjC.unwrap(v) || '') : '');
function run() {
  $.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.date);
  const f = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  return JSON.stringify(f && !f.isNil() ? { id: str(f.bundleIdentifier), name: str(f.localizedName), pid: Number(f.processIdentifier) } : null);
}`;

export const macFront = async () => JSON.parse(await jxa(JXA, [], { timeout: 2000 }));
