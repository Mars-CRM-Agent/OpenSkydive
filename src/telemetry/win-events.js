// Windows crashes no exception handler sees: WinUI's fail-fast for an exception in a DispatcherQueue callback (the
// stowed exception 0xC000027B) and native faults. Windows records each in the Application log as an `Application
// Error` event 1000 (exception code, faulting module and offset) and a `Windows Error Reporting` event 1001 of the
// same report id (for a stowed exception, the inner error and the module and offset WER buckets it by). At the next
// launch this reads those events of this very executable (the app's crash-reports/app.json names it) and leaves one
// pending report per crash (Mars_CRM/docs/crash-reports.md: kind "signal", type "0xC000027B:0x80131509", id UUIDv5 of
// "<exe name>:<report id>"). It reads the log only; it changes no system setting and sends no path, pid or name.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, renameSync, statSync, readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

export const NAMESPACE = "7f3c2a10-5e8b-4d1a-9c6e-2b4f8a1d0c35";
export const WER_GRACE_MS = 120_000; // event 1001 follows 1000 within seconds; a younger crash without it waits
const MAX_EVENTS = 50;
const MAX_SEEN = 200;
const CREATION_SLACK = 10_000_000n; // one second of FILETIME: the app and the event round the start time apart
const procLine = (s) => (/^(\d+)[ -](\d+)$/.exec(s.trim()) ?? []).slice(1);
const near = (list, pid, created) => (pid === null || created === null ? undefined : list.find(({ p, t }) =>
  BigInt(p) === pid && (t > created ? t - created : created - t) <= CREATION_SLACK));
const OWN = new Set(["openskydive.exe", "openskydive.dll", "openskydive-native.exe"]);

// RFC 9562 UUIDv5 of `name` under the contract's namespace.
export function uuidv5(name, ns = NAMESPACE) {
  const h = createHash("sha1").update(Buffer.from(ns.replace(/-/g, ""), "hex")).update(name, "utf8").digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// wevtutil /f:xml output -> [{time (ms), data: {Name: value}}].
export function parseEvents(xml) {
  const out = [];
  for (const ev of String(xml).split("</Event>")) {
    const t = /<TimeCreated SystemTime=['"]([^'"]+)['"]/.exec(ev);
    if (!t) continue;
    const data = {};
    for (const m of ev.matchAll(/<Data Name=['"]([A-Za-z0-9]+)['"](?:\/>|>([^<]*)<\/Data>)/g)) data[m[1]] = (m[2] ?? "").trim();
    out.push({ time: Date.parse(t[1]), data });
  }
  return out.filter((e) => Number.isFinite(e.time));
}

const hex = (s) => (/^(0x)?[0-9a-f]{1,16}$/i.test(s ?? "") ? BigInt(`0x${String(s).replace(/^0x/i, "")}`) : null);
const code = (n) => `0x${n.toString(16).toUpperCase().padStart(8, "0")}`;

function frame(module, offset) {
  const at = hex(offset);
  if (!module || at === null || at > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { own: OWN.has(module.toLowerCase()), module, offset: Number(at) };
}

// One fault event (and its WER event, if any) -> a pending report file's object, or null.
export function toReport(fault, wer, ctx) {
  const d = fault.data;
  const reportId = /^[0-9a-f-]{36}$/i.test(d.IntegratorReportId ?? "") ? d.IntegratorReportId.toLowerCase() : null;
  const exc = hex(d.ExceptionCode);
  if (!reportId || exc === null) return null;
  let type = code(exc);
  const frames = [frame(d.ModuleName, d.FaultingOffset)];
  const inner = wer && hex(wer.data.P7);
  if (inner !== null && inner !== undefined && inner !== exc) {
    type += `:${code(inner)}`; // a stowed exception: WER buckets by the inner error and the module that raised it
    frames.push(frame(wer.data.P4, wer.data.P8));
  }
  const version = /^\d+\.\d+\.\d+/.exec(d.AppVersion ?? "")?.[0];
  const same = !version || version === ctx.app_version;
  const { exe, ...envelope } = ctx;
  return {
    ...envelope,
    app_version: version ?? ctx.app_version,
    build: same ? ctx.build : d.AppVersion,
    report: {
      id: uuidv5(`${basename(winPath(exe))}:${reportId}`),
      occurred_at: new Date(fault.time).toISOString(),
      kind: "signal",
      type,
      frames: frames.filter(Boolean),
    },
  };
}

export function merge(handler, event) {
  if (!event?.report || !handler?.report) return handler;
  const native = event.report.frames;
  const frames = [...(handler.report.frames ?? []).slice(0, 32 - native.length), ...native];
  return { ...handler, report: { ...handler.report, id: event.report.id, kind: "signal", type: event.report.type, frames } };
}

const winPath = (p) => String(p ?? "").replace(/\\/g, "/");
const run = (xpath, count) => new Promise((ok) => execFile("wevtutil",
  ["qe", "Application", `/q:${xpath}`, "/f:xml", "/rd:true", `/c:${count}`],
  { timeout: 15_000, windowsHide: true, maxBuffer: 8 << 20 }, (e, out) => ok(e ? "" : String(out))));

export class WinEvents {
  // dir: <state>/crash-reports; deps (tests): {query(xpath, count) -> xml, now}.
  constructor({ dir, log = () => {}, deps = {} }) {
    Object.assign(this, { dir, log });
    this.query = deps.query ?? run;
    this.now = deps.now ?? Date.now;
    this.statePath = join(dir, "windows-events.state");
    this.scanned = null; // app.json's time at the last scan: each app launch rewrites it
  }

  // A new app launch since the last scan (the service may outlive a crashed app).
  due() {
    try { return statSync(join(this.dir, "app.json")).mtimeMs !== this.scanned; } catch { return false; }
  }

  read(name) { try { return readFileSync(join(this.dir, name), "utf8"); } catch { return ""; } }

  // Queues a pending report for each of this app's crash events since `since` (ms: when collection was turned on)
  // that the exception handler did not already write, and confirms the XAML handler's unconfirmed reports by the
  // same events (a process with no event lived on: its report is deleted). Returns how many were queued.
  async scan(since) {
    try { this.scanned = statSync(join(this.dir, "app.json")).mtimeMs; } catch {}
    let ctx = null;
    try { ctx = JSON.parse(this.read("app.json")); } catch {}
    const exeName = basename(winPath(ctx?.exe));
    if (!ctx?.exe || !/^[A-Za-z0-9._-]{1,64}$/.test(exeName)) return 0;
    const seen = this.read("windows-events.state").split("\n").filter(Boolean);
    const handled = this.read("handled-processes").split("\n").map(procLine).filter((m) => m.length)
      .map(([p, t]) => ({ p, t: BigInt(t) }));
    const held = this.unconfirmed();
    const faults = parseEvents(await this.query("*[System[Provider[@Name='Application Error'] and (EventID=1000)]]"
      + ` and *[EventData[Data[@Name='AppName']='${exeName}']]`, MAX_EVENTS));
    let added = 0;
    for (const f of faults) {
      const d = f.data;
      if (f.time < since || this.now() - f.time > 30 * 86_400_000) continue;
      if (d.PackageFullName || winPath(d.AppPath).toLowerCase() !== winPath(ctx.exe).toLowerCase()) continue;
      const id = (d.IntegratorReportId ?? "").toLowerCase();
      if (!id || seen.includes(id)) continue;
      const pid = hex(d.ProcessId), created = hex(d.ProcessCreationTime);
      const stashed = near(held, pid, created);
      if (stashed || !near(handled, pid, created)) {
        const wer = parseEvents(await this.query("*[System[Provider[@Name='Windows Error Reporting'] and (EventID=1001)]]"
          + ` and *[EventData[Data[@Name='ReportId']='${id}']]`, 1))[0];
        if (!wer && this.now() - f.time < WER_GRACE_MS) { if (stashed) stashed.used = true; continue; }
        const event = toReport(f, wer, ctx);
        if (stashed) { stashed.used = true; if (this.confirm(stashed.file, event)) added++; }
        else if (event && this.save(event)) added++;
      }
      seen.push(id);
    }
    this.writeState(seen);
    for (const u of held) if (!u.used && this.now() - u.mtime > WER_GRACE_MS) rmSync(u.file, { force: true });
    if (added) this.log(`crash reports: ${added} from the Windows event log`);
    return added;
  }

  // The XAML handler's reports waiting for their process's event: [{p, t, file, mtime}].
  unconfirmed() {
    const dir = join(this.dir, "unconfirmed");
    let names = [];
    try { names = readdirSync(dir).filter((n) => n.endsWith(".json")); } catch {}
    return names.map((n) => {
      const [p, t] = procLine(n.slice(0, -5));
      const file = join(dir, n);
      let mtime = 0;
      try { mtime = statSync(file).mtimeMs; } catch {}
      return p ? { p, t: BigInt(t), file, mtime } : null;
    }).filter(Boolean);
  }

  // The handler's report, given the event's id, kind and type (inner error) and its native frames after the managed
  // ones, so the crash is one report with both the .NET stack and the module and offset WER names.
  confirm(file, event) {
    try { return this.save(merge(JSON.parse(readFileSync(file, "utf8")), event)); }
    catch { return false; }
    finally { rmSync(file, { force: true }); }
  }

  save(pending) {
    if (!/^[0-9a-f-]{36}$/i.test(pending?.report?.id ?? "")) return false;
    try {
      const dir = join(this.dir, "pending");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${pending.report.id}.json`);
      writeFileSync(`${file}.tmp`, JSON.stringify(pending));
      renameSync(`${file}.tmp`, file);
      return true;
    } catch (e) { this.log(`crash reports: event not queued: ${e.message}`); return false; }
  }

  writeState(seen) {
    try { writeFileSync(this.statePath, seen.slice(-MAX_SEEN).join("\n") + "\n"); } catch {}
  }
}
