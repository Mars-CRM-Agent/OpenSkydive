// Crash reports of the OpenSkydive apps. The app that crashed writes one allowlisted report per crash into
// <state>/crash-reports/pending (macOS from MetricKit, Windows from its unhandled-exception handlers), but only while
// the `enabled` marker beside it exists. This service keeps that marker in step with the account (signed in and
// the usage log on, the same rule as UsageLog.enabled), deletes pending reports when either is missing, and sends
// them to POST /api/openskydive/crash-reports after GET /api/public/crash-reports/status says the server takes them.
// It never retries in a loop: a run that must wait (offline, 429, 5xx) stops trying until the service starts again.
import { readdirSync, readFileSync, writeFileSync, rmSync, mkdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { envelope, envelopeKey, report } from "./crash-wire.js";
import { WinEvents } from "./win-events.js";

export const MAX_PER_REQUEST = 10;
export const MAX_KEPT = 50;
const MAX_AGE_MS = 30 * 86_400_000;
const FIRST_MS = 10_000; // after launch, off the launch path
const EVERY_MS = 60_000; // picks up a report the app wrote after launch (MetricKit delivers it then)

export class CrashReports {
  // account: Account (token, store, api.base); dir: <state>/crash-reports; deps (tests): {fetch, now, firstMs, everyMs}.
  constructor({ account, dir, log = () => {}, deps = {} }) {
    Object.assign(this, { account, dir, log });
    this.pendingDir = join(dir, "pending");
    this.marker = join(dir, "enabled");
    this.fetch = deps.fetch ?? globalThis.fetch;
    this.now = deps.now ?? Date.now;
    this.firstMs = deps.firstMs ?? FIRST_MS;
    this.everyMs = deps.everyMs ?? EVERY_MS;
    this.waiting = false; // a send this run must wait for the next service start
    this.sending = null;
    this.timers = [];
    // Windows: crashes no handler saw (a DispatcherQueue callback's fail-fast, a native fault), from the event log.
    this.events = deps.events ?? (process.platform === "win32" ? new WinEvents({ dir, log }) : null);
  }

  // Signed in and the usage log not turned off (UsageLog.enabled).
  get enabled() {
    const s = this.account.store.load();
    return !!s.token && s.usage_log !== false;
  }

  start() {
    this.sync();
    const first = setTimeout(() => { this.send().catch(() => {}); }, this.firstMs);
    const every = setInterval(() => { if (this.pending().length || this.events?.due()) this.send().catch(() => {}); }, this.everyMs);
    first.unref?.(); every.unref?.();
    this.timers = [first, every];
  }

  stop() { this.timers.forEach((t) => clearTimeout(t)); this.timers = []; }

  // The marker follows the account; turned off or signed out, pending reports are deleted.
  sync() {
    try {
      if (this.enabled) {
        mkdirSync(this.dir, { recursive: true });
        if (!existsSync(this.marker)) writeFileSync(this.marker, "", { mode: 0o600 });
        return true;
      }
      rmSync(this.marker, { force: true });
      this.clear();
    } catch (e) { this.log(`crash reports: state not updated: ${e.message}`); }
    return false;
  }

  clear() {
    rmSync(this.pendingDir, { recursive: true, force: true });
    rmSync(join(this.dir, "unconfirmed"), { recursive: true, force: true }); // Windows: XAML reports awaiting their event
  }

  // Pending report files, newest first: [{file, mtime}].
  pending() {
    try {
      return readdirSync(this.pendingDir).filter((n) => n.endsWith(".json"))
        .map((n) => { const file = join(this.pendingDir, n); return { file, mtime: statSync(file).mtimeMs }; })
        .sort((a, b) => b.mtime - a.mtime);
    } catch { return []; }
  }

  // Readable, allowlisted reports; drops any that are unreadable, outside the allowlist, older than 30 days or past 50.
  load() {
    const now = this.now();
    const out = [];
    for (const [i, { file, mtime }] of this.pending().entries()) {
      let p = null;
      try { p = JSON.parse(readFileSync(file, "utf8")); } catch {}
      const e = envelope(p);
      const r = e && report(p.report, now);
      if (!e || !r || i >= MAX_KEPT || now - mtime > MAX_AGE_MS) { rmSync(file, { force: true }); continue; }
      out.push({ file, envelope: e, report: r });
    }
    return out;
  }

  send() {
    if (!this.sending) this.sending = this.drain().finally(() => { this.sending = null; });
    return this.sending;
  }

  async drain() {
    const result = { sent: 0, duplicates: 0 };
    if (!this.sync() || this.waiting) return result;
    await this.scanEvents();
    let items = this.load();
    if (!items.length) return result;
    const status = await this.status();
    if (status === "wait") { this.waiting = true; return result; }
    if (status === "off") { this.clear(); return result; }
    const groups = new Map();
    for (const it of items) {
      const k = envelopeKey(it.envelope);
      groups.set(k, [...(groups.get(k) ?? []), it]);
    }
    for (const group of groups.values()) {
      for (let i = 0; i < group.length; i += MAX_PER_REQUEST) {
        const batch = group.slice(i, i + MAX_PER_REQUEST);
        const r = await this.post(batch[0].envelope, batch.map((x) => x.report));
        if (r.outcome === "wait") { this.waiting = true; return result; }
        if (r.outcome === "off") { this.clear(); return result; }
        // Sent (duplicates are success) or refused as a client bug: either way the batch is done.
        batch.forEach((x) => rmSync(x.file, { force: true }));
        if (r.outcome === "sent") { result.sent += r.accepted; result.duplicates += r.duplicates; }
        if (!this.enabled) { this.clear(); return result; } // turned off meanwhile
      }
    }
    return result;
  }

  // Event-log crashes since collection was turned on (the marker's time): none from a time the switch was off.
  async scanEvents() {
    if (!this.events?.due()) return;
    try { await this.events.scan(statSync(this.marker).mtimeMs); }
    catch (e) { this.log(`crash reports: event log not read: ${e.message}`); }
  }

  // "on", "off" (delete pending: not accepting, 401/403/404 or another 4xx) or "wait" (offline, 408, 429, 5xx).
  async status() {
    let res;
    try {
      res = await this.fetch(`${this.account.api.base}/api/public/crash-reports/status`, { signal: AbortSignal.timeout(10_000) });
    } catch (e) { this.log(`crash reports: status not read: ${e.message}`); return "wait"; }
    if (res.status === 408 || res.status === 429 || res.status >= 500) return "wait";
    if (!res.ok) return "off";
    const body = await res.json().catch(() => null);
    return body?.accepting === true ? "on" : "off";
  }

  async post(env, reports) {
    const token = this.account.token;
    if (!token) return { outcome: "wait" };
    let res;
    try {
      res = await this.fetch(`${this.account.api.base}/api/openskydive/crash-reports`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ ...env, reports }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) { this.log(`crash reports: upload failed: ${e.message}`); return { outcome: "wait" }; }
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      this.log(`crash reports: sent ${body.accepted ?? 0}, ${body.duplicates ?? 0} already there`);
      return { outcome: "sent", accepted: body.accepted ?? 0, duplicates: body.duplicates ?? 0 };
    }
    if (res.status === 400) {
      this.log(`crash reports: ${reports.length} refused (${body.error ?? "HTTP 400"} ${body.field ?? ""})`);
      return { outcome: "refused" };
    }
    if (res.status === 403) return { outcome: "off" }; // intake turned off
    // 401 (the device token), 408, 429, 5xx: keep them for a later launch.
    this.log(`crash reports: upload waits (HTTP ${res.status})`);
    return { outcome: "wait" };
  }
}
