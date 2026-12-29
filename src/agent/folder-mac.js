// Where Finder's front window is, for folder-probe.js, read without asking the user for anything new.
// A Finder window exposes no attribute with its own folder (AXDocument and the title proxy carry none), but in list
// and icon view each item carries its file URL (AXURL), and the window's folder is the items' parent. So, in the
// service's osascript pool (JXA), which runs under the app's Accessibility grant:
//   1. Accessibility: the front window with identifier FinderWindow; inside it the list or icon view; the parent
//      folder of its items. Items deeper in an expanded list row sit under that folder; items that do not (search
//      results, column view) leave the location unread. An empty folder shows no item and is unread too.
//   2. Apple Events, only when this process may already automate Finder: AEDeterminePermissionToAutomateTarget with
//      askUserIfNeeded false never prompts; 0 reads the target of Finder window 1.
//   3. Otherwise the location is unavailable. Main never sent Finder Apple Events (folders open through
//      /usr/bin/open), so most Macs have no such grant, and the check must cost them nothing.
// Output: {via: "ax" | "ae", path} (path "" when Finder has no window) or {via: null, ax, perm}.
export const FINDER = `ObjC.import('AppKit'); ObjC.import('CoreServices');
ObjC.bindFunction('AXIsProcessTrusted', ['bool', []]);
ObjC.bindFunction('AXUIElementCreateApplication', ['id', ['int']]);
ObjC.bindFunction('AXUIElementCopyAttributeValue', ['int', ['id', 'id', 'id *']]);
ObjC.bindFunction('AEDeterminePermissionToAutomateTarget', ['int', ['void *', 'unsigned int', 'unsigned int', 'bool']]);
function ax() {
  if (!$.AXIsProcessTrusted()) return { ax: 'untrusted' };
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.apple.finder');
  if (!apps.count) return { ax: 'no-finder' };
  const get = (el, a) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(a), r) === 0 ? r[0] : null; };
  const str = (el, a) => { const v = get(el, a); return v ? String(ObjC.unwrap(v)) : ''; };
  const kids = (el) => { const k = get(el, 'AXChildren'); const out = []; for (let i = 0; k && i < k.count; i++) out.push(k.objectAtIndex(i)); return out; };
  const wins = get($.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier), 'AXWindows');
  if (!wins) return { ax: 'no-windows-attr' };
  let win = null;
  for (let i = 0; i < wins.count && !win; i++) if (str(wins.objectAtIndex(i), 'AXIdentifier') === 'FinderWindow') win = wins.objectAtIndex(i);
  if (!win) return { via: 'ax', path: '' };
  let view = null, seen = 0;
  const find = (el, d) => { if (view || d > 8 || ++seen > 400) return; if (/^(ListView|IconView)$/.test(str(el, 'AXIdentifier'))) { view = el; return; } for (const k of kids(el)) find(k, d + 1); };
  find(win, 0);
  if (!view) return { ax: 'no-view' };
  const dirs = []; let n = 0;
  const walk = (el, d) => { if (d > 6 || ++n > 600 || dirs.length >= 50) return; const u = get(el, 'AXURL'); if (u && u.filePathURL) { dirs.push(ObjC.unwrap(u.filePathURL.path).replace(/\\/[^/]*\\/?$/, '') || '/'); return; } for (const k of kids(el)) walk(k, d + 1); };
  walk(view, 0);
  if (!dirs.length) return { ax: 'no-items' };
  const top = dirs.reduce((a, b) => (b.length < a.length ? b : a));
  if (!dirs.every((p) => p === top || p.startsWith(top === '/' ? '/' : top + '/'))) return { ax: 'mixed' };
  return { via: 'ax', path: top };
}
function run() {
  let a; try { a = ax(); } catch (e) { a = { ax: 'error' }; }
  if (a.via) return JSON.stringify(a);
  const perm = $.AEDeterminePermissionToAutomateTarget($.NSAppleEventDescriptor.descriptorWithBundleIdentifier('com.apple.finder').aeDesc, 0x2A2A2A2A, 0x2A2A2A2A, false);
  if (perm !== 0) return JSON.stringify({ via: null, ax: a.ax, perm });
  const w = Application('com.apple.finder').finderWindows;
  return JSON.stringify({ via: 'ae', path: w.length ? ObjC.unwrap($.NSURL.URLWithString(w[0].target().url()).path) : '' });
}`;
