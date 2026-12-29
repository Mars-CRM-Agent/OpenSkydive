// What the Mac knows about its apps, read through the resident osascript workers (osa/pool.js):
// - runningMac(): every regular app that runs, hidden, minimized and other-Space ones included, plus the Dock's
//   pinned apps and which app is in front;
// - bundlesMac(paths): each bundle's id and its names in every language it ships (lproj InfoPlist.strings or one
//   InfoPlist.loctable), the names #212 resolves one at a time (executor/app-id.js).
import { jxa } from "../osa/pool.js";

const HEAD = `ObjC.import('AppKit');
const str = (v) => (v && !v.isNil() ? String(ObjC.unwrap(v) || '') : '');`;

const RUNNING = `${HEAD}
function run() {
  $.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.date);
  const ws = $.NSWorkspace.sharedWorkspace, all = ws.runningApplications, apps = [];
  for (let i = 0; i < all.count; i++) {
    const a = all.objectAtIndex(i), id = str(a.bundleIdentifier);
    if (!id || Number(a.activationPolicy) !== 0) continue;
    apps.push({ id, name: str(a.localizedName), pid: Number(a.processIdentifier), hidden: Boolean(a.hidden), path: a.bundleURL && !a.bundleURL.isNil() ? str(a.bundleURL.path) : '' });
  }
  const dock = [];
  const d = $.NSUserDefaults.alloc.initWithSuiteName('com.apple.dock');
  const tiles = d && !d.isNil() ? ObjC.deepUnwrap(d.objectForKey('persistent-apps')) : null;
  for (const t of tiles || []) { const x = t && t['tile-data']; if (x && x['bundle-identifier']) dock.push({ id: x['bundle-identifier'], name: x['file-label'] || '' }); }
  const f = ws.frontmostApplication;
  return JSON.stringify({ apps, dock, front: f && !f.isNil() ? str(f.bundleIdentifier) : null });
}`;

const BUNDLES = `${HEAD}
function run(argv) {
  const out = [];
  for (const path of JSON.parse(argv[0])) {
    const b = $.NSBundle.bundleWithPath($(path));
    if (!b || b.isNil()) continue;
    const id = str(b.bundleIdentifier); if (!id) continue;
    const names = [];
    const take = (d) => { if (!d || d.isNil() || !d.objectForKey) return; for (const k of ['CFBundleDisplayName', 'CFBundleName']) { const v = d.objectForKey($(k)); if (v && !v.isNil() && v.isKindOfClass($.NSString)) { const s = str(v).trim(); if (s && !names.includes(s)) names.push(s); } } };
    take(b.localizedInfoDictionary); take(b.infoDictionary);
    const t = b.pathForResourceOfType($('InfoPlist'), $('loctable'));
    const table = t && !t.isNil() ? $.NSDictionary.dictionaryWithContentsOfFile(t) : null;
    const tables = table && !table.isNil() ? table.allValues : null;
    for (let j = 0; tables && j < tables.count; j++) if (tables.objectAtIndex(j).isKindOfClass($.NSDictionary)) take(tables.objectAtIndex(j));
    const locs = b.localizations;
    for (let j = 0; locs && !locs.isNil() && j < locs.count; j++) {
      const p = b.pathForResourceOfTypeInDirectoryForLocalization($('InfoPlist'), $('strings'), $(), locs.objectAtIndex(j));
      if (p && !p.isNil()) take($.NSDictionary.dictionaryWithContentsOfFile(p));
    }
    const ui = b.objectForInfoDictionaryKey($('LSUIElement')), bg = b.objectForInfoDictionaryKey($('LSBackgroundOnly'));
    const on = (v) => Boolean(v && !v.isNil() && Number(v.intValue));
    out.push({ path, id, names, agent: on(ui) || on(bg) });
  }
  return JSON.stringify(out);
}`;

export const runningMac = async (run = jxa) => JSON.parse(await run(RUNNING, [], { timeout: 5000 }));
export const bundlesMac = async (paths, run = jxa) => (paths.length ? JSON.parse(await run(BUNDLES, [JSON.stringify(paths)], { timeout: 20000 })) : []);
