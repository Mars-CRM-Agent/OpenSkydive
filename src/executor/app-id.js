// Resolve a macOS app name (English name, localized name, .app path or bundle id) to its bundle
// identifier once so foreground checks, window lookups and hit tests compare bundle ids rather than
// localizedName (which varies by language, e.g. "备忘录" for Notes on a Chinese macOS). A name in a
// language other than the system's ("微信" for WeChat on an English macOS) resolves through the
// running app's localized InfoPlist.strings.
import { jxa } from "../osa/pool.js";

const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const TTL_MS = 60000;

const JXA = `ObjC.import('AppKit'); ObjC.import('Foundation');
function str(v) { return v && !v.isNil() ? String(ObjC.unwrap(v) || '') : ''; }
function bundleIdAt(path) {
  if (!path) return '';
  const b = $.NSBundle.bundleWithPath($(path));
  return b && !b.isNil() ? str(b.bundleIdentifier) : '';
}
function run(argv) {
  const raw = String(argv[0] || '').trim();
  if (!raw) return '';
  const want = raw.toLowerCase();
  const stem = raw.replace(/\\/+$/, '').split('/').pop().replace(/\\.app$/i, '').toLowerCase();
  const ws = $.NSWorkspace.sharedWorkspace;
  const all = ws.runningApplications;
  // A view service or agent can share an app's name (Shortcuts' ShortcutsViewService is "Shortcuts" too
  // and runs while its editor shows a token): a regular app wins, any other match only when none is.
  let other = '';
  const hit = (a, bid) => { if (Number(a.activationPolicy) === 0) return bid; if (!other) other = bid; return ''; };
  for (let i = 0; i < all.count; i++) {
    const a = all.objectAtIndex(i);
    const bid = str(a.bundleIdentifier);
    if (!bid) continue;
    const loc = str(a.localizedName).toLowerCase();
    const path = a.bundleURL && !a.bundleURL.isNil() ? str(a.bundleURL.path) : '';
    const base = path ? path.replace(/\\/+$/, '').split('/').pop().replace(/\\.app$/i, '').toLowerCase() : '';
    if (bid.toLowerCase() === want || loc === want || loc === stem || (path && path.toLowerCase() === want) || (base && base === stem)) { if (hit(a, bid)) return bid; continue; }
    if (path) {
      const b = $.NSBundle.bundleWithPath($(path));
      if (b && !b.isNil()) {
        for (const dict of [b.infoDictionary, b.localizedInfoDictionary]) {
          if (!dict || dict.isNil()) continue;
          for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
            const v = str(dict.objectForKey($(key))).toLowerCase();
            if (v && (v === want || v === stem) && hit(a, bid)) return bid;
          }
        }
      }
    }
  }
  if (raw.startsWith('/') || /\\.app$/i.test(raw)) {
    const bid = bundleIdAt(raw);
    if (bid) return bid;
  }
  for (const q of stem && stem !== want ? [raw, raw.replace(/\\.app$/i, '')] : [raw]) {
    const p = str(ws.fullPathForApplication($(q)));
    const bid = bundleIdAt(p);
    if (bid) return bid;
  }
  // The app's name in another language than the system's ("微信" or "访达" on an English macOS): the
  // CFBundleName / CFBundleDisplayName of a running app's localizations, in each lproj's
  // InfoPlist.strings (most apps) or in one InfoPlist.loctable (Apple's apps).
  if (!other && /[^\\x00-\\x7f]/.test(raw)) { // ASCII names never take this scan (~1.5 s when nothing matches)
    const named = (d) => d && !d.isNil() && ['CFBundleName', 'CFBundleDisplayName'].some((k) => str(d.objectForKey($(k))).toLowerCase() === want);
    for (let i = 0; i < all.count; i++) {
      const a = all.objectAtIndex(i);
      const bid = str(a.bundleIdentifier);
      const path = bid && a.bundleURL && !a.bundleURL.isNil() ? str(a.bundleURL.path) : '';
      const b = path ? $.NSBundle.bundleWithPath($(path)) : null;
      if (!b || b.isNil()) continue;
      const t = b.pathForResourceOfType($('InfoPlist'), $('loctable'));
      const table = t && !t.isNil() ? $.NSDictionary.dictionaryWithContentsOfFile(t) : null;
      const tables = table && !table.isNil() ? table.allValues : null;
      for (let j = 0; tables && j < tables.count; j++) if (named(tables.objectAtIndex(j)) && hit(a, bid)) return bid;
      const locs = b.localizations;
      for (let j = 0; locs && !locs.isNil() && j < locs.count; j++) {
        const p = b.pathForResourceOfTypeInDirectoryForLocalization($('InfoPlist'), $('strings'), $(), locs.objectAtIndex(j));
        if (p && !p.isNil() && named($.NSDictionary.dictionaryWithContentsOfFile(p)) && hit(a, bid)) return bid;
      }
    }
  }
  return other;
}`;

export function isBundleId(app) {
  const s = String(app || "").trim();
  return BUNDLE_ID.test(s) && !s.endsWith(".app");
}

function jxaProbe(app) {
  if (process.platform !== "darwin") return Promise.resolve("");
  return jxa(JXA, [app], { timeout: 5000 }).catch(() => "");
}

const cache = new Map(); // lowercased input -> { id, at }

export function clearBundleIdCache() { cache.clear(); }

// Bundle id for `app`, or null when it cannot be resolved. Caches positive hits for TTL_MS.
export async function resolveBundleId(app, { probe = jxaProbe, now = Date.now, useCache = probe === jxaProbe } = {}) {
  const s = String(app || "").trim();
  if (!s) return null;
  if (isBundleId(s)) return s;
  const key = s.toLowerCase();
  if (useCache) {
    const hit = cache.get(key);
    if (hit && now() - hit.at < TTL_MS) return hit.id;
  }
  const id = (await probe(s)) || null;
  if (id && useCache) cache.set(key, { id, at: now() });
  return id;
}

// Resolved bundle id when known, otherwise `app` unchanged.
export async function resolveApp(app, opts) {
  return (await resolveBundleId(app, opts)) ?? app;
}
