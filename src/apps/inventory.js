// The apps this computer really has: running (hidden, minimized and other-desktop ones included), installed, and in
// the Dock or taskbar, each with its id and its names in every language it ships. Names a user says are matched
// against this list (resolve.js), and an app the planner wants to open must be in it (agent/aim.js).
// Entry: {id, name, names, path, running, hidden, active, dock, pid, windows?}; id is a bundle id on the Mac, and on
// Windows an image name while it runs, else the program's path or AppUserModelID (what the helper and the shell open).
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { platform } from "../platform/index.js";
import { runningMac, bundlesMac } from "./mac-probe.js";
import { familyOf, installedWin, newLinksWin, runningWin } from "./win-probe.js";

const MAC_DIRS = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", join(homedir(), "Applications")];
const MAC_EXTRA = ["/System/Library/CoreServices/Finder.app"];
const RUNNING_MS = 800;
const INSTALLED_MS = 30_000;
const NEW_MS = 1000; // how often a request looks for apps installed since that list was read
const VERSION = 1; // of the cache file
const NONE = { apps: [], front: null, dock: [] };
const BATCH = 25; // bundles per call, so other scripts get their turn

const lower = (s) => String(s ?? "").toLowerCase();
const stem = (p) => String(p).split(/[\\/]/).at(-1).replace(/\.(?:app|exe)$/i, "");
const uniq = (l) => [...new Map(l.filter(Boolean).map((s) => [lower(s), s])).values()];

// The one Start menu entry of a package, or -1 (a package may hold several apps).
const onlyOne = (disk, family) => { const l = family ? disk.flatMap((d, i) => (familyOf({ aumid: d.aumid }) === family ? [i] : [])) : []; return l.length === 1 ? l[0] : -1; };

export class AppInventory {
  // Every probe is injected by tests. cacheFile null keeps the installed list in memory only.
  constructor({ os = platform.name, cacheFile = undefined, running, installed, added, now = Date.now, log = () => {} } = {}) {
    Object.assign(this, { os, now, log, own: /^fun\.brezza\.openskydive|^openskydive(?:-native)?\.exe$/i });
    this.cacheFile = cacheFile === undefined ? join(platform.stateDir(), "apps.json") : cacheFile;
    this.readRunning = running ?? (os === "win32" ? () => runningWin() : () => runningMac());
    this.readInstalled = installed ?? (os === "win32" ? () => installedWin() : () => this.scanMac());
    // Apps installed since the list was read, in a few ms: the Mac's whole folder scan is that fast.
    this.readNew = added ?? (installed ? async () => [] : os === "win32" ? () => newLinksWin(this.disk) : () => this.scanMac());
    this.newAt = -NEW_MS; this.looking = null;
    this.live = null; // {at, value: promise}
    this.disk = null; // installed entries
    this.diskAt = 0;
    this.scan = null;
    this.known = null; // the last list, for an answer without waiting
    this.ran = false; // the running apps were read once
    this.ready = false; // one whole list was read, installed and running apps both: until then a name it lacks may be here
  }

  /** Reads both halves in the background, side by side, so the first request finds them. */
  warm() { return Promise.all([this.installed({ wait: true }), this.running().catch(() => null)]).then(() => this.list()).catch(() => []); }

  running({ fresh = false } = {}) {
    // The first read takes seconds on Windows (win-host.js compiles): whoever asks meanwhile gets that one, not another behind it.
    if (this.live && (!this.ran || (!fresh && this.now() - this.live.at < RUNNING_MS))) return this.live.value;
    const value = Promise.resolve().then(() => this.readRunning()).then((v) => {
      if (!this.ran) { this.ran = true; if (this.live?.value === value) this.live.at = this.now(); } // seconds later, and as new as it gets
      return v;
    });
    this.live = { at: this.now(), value };
    value.catch(() => { if (this.live?.value === value) this.live = null; });
    return value;
  }

  async installed({ wait = false } = {}) {
    if (!this.disk && this.cacheFile) {
      try { const c = JSON.parse(readFileSync(this.cacheFile, "utf8")); if (c.version === VERSION && c.os === this.os) this.disk = c.apps; } catch { /* no cache yet */ }
    }
    if (!this.scan && (!this.disk || this.now() - this.diskAt > INSTALLED_MS)) {
      this.scan = Promise.resolve().then(() => this.readInstalled()).then((apps) => {
        this.disk = apps; this.diskAt = this.now(); this.newAt = -NEW_MS; // it may lack an app seconds old: look again
        if (this.cacheFile) try { writeFileSync(this.cacheFile, JSON.stringify({ version: VERSION, os: this.os, apps }), { mode: 0o600 }); } catch (e) { this.log(`apps: could not keep the list: ${e.message}`); }
      }).catch((e) => { this.log(`apps: could not read the installed apps: ${e.message}`); this.diskAt = this.now(); }).finally(() => { this.scan = null; });
    }
    if (this.scan && (wait || !this.disk)) await this.scan;
    await this.lookForNew();
    return this.disk ?? [];
  }

  lookForNew() {
    if (this.now() - this.newAt < NEW_MS) return this.looking;
    this.newAt = this.now();
    return (this.looking = Promise.resolve().then(() => this.readNew()).then((apps) => {
      const ids = new Set(apps.map((a) => lower(a.id)));
      // Shortcuts of the last hour alone are not the Start menu: they only add to a list that was read.
      if (ids.size && (this.disk || this.os !== "win32")) this.disk = [...(this.disk ?? []).filter((d) => !ids.has(lower(d.id))), ...apps];
    }).catch((e) => this.log(`apps: could not look for new apps: ${e.message}`)));
  }

  /** The list once a reading under way is in, for a name the kept one lacks. */
  async again() { await this.scan; return this.list({ fresh: true }); }

  // Mac: folder listing each time; a bundle's names are read again only when it changed.
  async scanMac() {
    const known = new Map((this.disk ?? []).map((a) => [a.path, a]));
    const paths = MAC_DIRS.flatMap((d) => { try { return readdirSync(d).filter((f) => f.endsWith(".app")).map((f) => join(d, f)); } catch { return []; } }).concat(MAC_EXTRA);
    const seen = paths.map((path) => { try { return { path, mtime: Math.round(statSync(path).mtimeMs) }; } catch { return null; } }).filter(Boolean);
    const stale = seen.filter((s) => known.get(s.path)?.mtime !== s.mtime);
    for (let i = 0; i < stale.length; i += BATCH) {
      const part = stale.slice(i, i + BATCH);
      for (const b of await bundlesMac(part.map((s) => s.path))) {
        const mtime = part.find((s) => s.path === b.path)?.mtime;
        known.set(b.path, { id: b.id, name: b.names[0] ?? stem(b.path), names: uniq([stem(b.path), ...b.names]), path: b.path, mtime, agent: b.agent });
      }
    }
    return seen.map((s) => known.get(s.path)).filter(Boolean);
  }

  /** Every app, running ones first. */
  async list({ fresh = false } = {}) {
    const [live, disk] = await Promise.all([this.running({ fresh }).catch(() => null), this.installed()]);
    this.known = this.join(live ?? NONE, disk);
    if (live && this.disk) this.ready = true;
    return this.known;
  }

  /** What is installed, as read from disk so far, for a request that comes before the first whole list. What runs is not known in it. */
  kept() { return this.join(NONE, this.disk ?? []); }

  join(live, disk) {
    const dock = new Set((live.dock ?? []).map((d) => lower(d.id)));
    const out = [];
    const used = new Set();
    for (const a of live.apps) {
      if (this.own.test(a.id)) continue;
      const i = this.os === "win32" ? disk.findIndex((d) => (a.aumid && lower(d.aumid) === lower(a.aumid)) || (a.path && lower(d.path) === lower(a.path)) || (d.image && d.image === a.image))
        : disk.findIndex((d) => lower(d.id) === lower(a.id));
      const at = i < 0 && this.os === "win32" && !a.aumid ? onlyOne(disk, familyOf(a)) : i, d = at >= 0 ? disk[at] : null;
      if (d) used.add(at);
      out.push({ ...a, name: (this.os === "win32" ? d?.name : null) ?? a.name, names: uniq([a.name, d?.name, ...(d?.names ?? []), a.path && stem(a.path)]), open: d?.id ?? a.id,
        running: true, hidden: !!a.hidden, active: lower(a.id) === lower(live.front), dock: !!d?.dock || dock.has(lower(a.id)) });
    }
    disk.forEach((d, i) => {
      if (used.has(i) || this.own.test(d.id) || this.own.test(d.image ?? "")) return;
      out.push({ ...d, open: d.id, running: false, hidden: false, active: false, dock: !!d.dock || dock.has(lower(d.id)) });
    });
    return out;
  }
}
