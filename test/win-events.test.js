import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, utimesSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WinEvents, uuidv5, parseEvents, toReport, NAMESPACE } from "../src/telemetry/win-events.js";
import { report, envelope } from "../src/telemetry/crash-wire.js";

const EXE = "C:\\Users\\u\\AppData\\Local\\Programs\\OpenSkydive\\OpenSkydive.exe";
const RID = "0b7c4a7e-1f2d-4c3b-9a8e-6d5f4e3c2b1a";
const NOW = Date.parse("2026-12-26T10:00:00Z");
const CTX = { platform: "windows", channel: "testing", app_version: "0.1.57", build: "274c0264abcd", os_version: "10.0.26100.0", arch: "x86_64", exe: EXE };

const xml = (provider, at, data) => `<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='${provider}'/>`
  + `<TimeCreated SystemTime='${at}'/></System><EventData>${Object.entries(data).map(([k, v]) => `<Data Name='${k}'>${v}</Data>`).join("")}</EventData></Event>`;
const fault = (over = {}) => xml("Application Error", over.at ?? "2026-12-26T09:50:00.123Z", {
  AppName: "OpenSkydive.exe", AppVersion: "0.1.57.0", ModuleName: "CoreMessagingXP.dll", ExceptionCode: "c000027b",
  FaultingOffset: "0000000000097c71", ProcessId: "0x1a2c", ProcessCreationTime: "0x1dd7650a1b2c3d4", AppPath: EXE,
  PackageFullName: "", IntegratorReportId: RID, ...over.data });
const wer = xml("Windows Error Reporting", "2026-12-26T09:50:03Z", { EventName: "APPCRASH", P4: "combase.dll", P7: "80131509", P8: "000000000005cf34", ReportId: RID });

function setup({ faults = [fault()], wers = [wer], handled = "" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-winev-"));
  writeFileSync(join(dir, "app.json"), JSON.stringify(CTX));
  if (handled) writeFileSync(join(dir, "handled-processes"), handled);
  const queries = [];
  const query = async (q) => { queries.push(q); return q.includes("EventID=1000") ? faults.join("") : wers.join(""); };
  return { dir, queries, ev: new WinEvents({ dir, deps: { query, now: () => NOW } }) };
}
const pending = (dir) => { try { return readdirSync(join(dir, "pending")).map((n) => JSON.parse(readFileSync(join(dir, "pending", n), "utf8"))); } catch { return []; } };

test("uuidv5 matches the RFC 9562 example", () => {
  assert.equal(uuidv5("www.example.com", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"), "2ed6657d-e927-568b-95e1-2665a8aea6a2");
  assert.match(uuidv5("x"), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(NAMESPACE, "7f3c2a10-5e8b-4d1a-9c6e-2b4f8a1d0c35");
});

test("a DispatcherQueue fail-fast becomes a signal report with the inner error, modules and offsets", async () => {
  const { dir, ev, queries } = setup();
  assert.equal(await ev.scan(0), 1);
  const [p] = pending(dir);
  assert.deepEqual(envelope(p), { platform: "windows", channel: "testing", app_version: "0.1.57", build: "274c0264abcd", os_version: "10.0.26100.0", arch: "x86_64" });
  const r = report(p.report, NOW);
  assert.equal(r.id, uuidv5(`OpenSkydive.exe:${RID}`));
  assert.equal(r.kind, "signal");
  assert.equal(r.type, "0xC000027B:0x80131509");
  assert.equal(r.occurred_at, "2026-12-26T09:50:00.123Z");
  assert.deepEqual(r.frames, [{ own: false, module: "CoreMessagingXP.dll", offset: 0x97c71 }, { own: false, module: "combase.dll", offset: 0x5cf34 }]);
  assert.equal(JSON.stringify(p).includes("Users"), false, "no path leaves the machine");
  assert.match(queries[0], /AppName'\]='OpenSkydive\.exe'/);
  assert.equal(await ev.scan(0), 0, "a report id is queued once");
});

test("a native fault without a stowed exception keeps the plain code", () => {
  const [f] = parseEvents(fault({ data: { ExceptionCode: "c0000005", ModuleName: "OpenSkydive.dll", FaultingOffset: "1234" } }));
  const [w] = parseEvents(xml("Windows Error Reporting", "2026-12-26T09:50:03Z", { P4: "OpenSkydive.dll", P7: "c0000005", P8: "1234" }));
  const r = toReport(f, w, CTX).report;
  assert.equal(r.type, "0xC0000005");
  assert.deepEqual(r.frames, [{ own: true, module: "OpenSkydive.dll", offset: 0x1234 }]);
});

test("skips crashes the handler wrote, other copies, packaged apps, crashes from before the switch, old ones", async () => {
  const created = BigInt("0x1dd7650a1b2c3d4");
  assert.equal(await setup({ handled: `${0x1a2c} ${created + 3000000n}\n` }).ev.scan(0), 0, "same pid, start within 1 s");
  assert.equal(await setup({ handled: `${0x1a2c} ${created + 900000000n}\n` }).ev.scan(0), 1, "a reused pid is another process");
  assert.equal(await setup({ faults: [fault({ data: { AppPath: "D:\\other\\OpenSkydive.exe" } })] }).ev.scan(0), 0);
  assert.equal(await setup({ faults: [fault({ data: { PackageFullName: "OpenSkydive_1.0_x64__abc" } })] }).ev.scan(0), 0);
  assert.equal(await setup().ev.scan(Date.parse("2026-12-26T09:55:00Z")), 0, "before the marker");
  assert.equal(await setup({ faults: [fault({ at: "2026-11-01T00:00:00Z" })] }).ev.scan(0), 0, "older than 30 days");
});

test("a fresh crash waits for its WER event; an old one goes without it", async () => {
  const young = setup({ faults: [fault({ at: "2026-12-26T09:59:30Z" })], wers: [] });
  assert.equal(await young.ev.scan(0), 0);
  assert.doesNotMatch(readFileSync(join(young.dir, "windows-events.state"), "utf8"), new RegExp(RID), "kept for a later scan");
  const old = setup({ wers: [] });
  assert.equal(await old.ev.scan(0), 1);
  assert.equal(pending(old.dir)[0].report.type, "0xC000027B");
});

test("scans once per app launch and not without the app's context", async () => {
  const { dir, ev } = setup();
  assert.equal(ev.due(), true);
  await ev.scan(0);
  assert.equal(ev.due(), false);
  utimesSync(join(dir, "app.json"), new Date(), new Date(NOW + 5000));
  assert.equal(ev.due(), true);
  const bare = new WinEvents({ dir: mkdtempSync(join(tmpdir(), "osd-winev-")), deps: { query: async () => { throw new Error("no query"); } } });
  assert.equal(bare.due(), false);
  assert.equal(await bare.scan(0), 0);
});

test("an XAML handler report is sent only when its process left an Application Error event", async () => {
  const created = BigInt("0x1dd7650a1b2c3d4");
  const stash = (dir, pid, t, mtime = NOW) => {
    mkdirSync(join(dir, "unconfirmed"), { recursive: true });
    const file = join(dir, "unconfirmed", `${pid}-${t}.json`);
    writeFileSync(file, JSON.stringify({ ...CTX, exe: undefined, report: { id: "8d6e1c2a-3b4f-4a5e-9c7d-1e2f3a4b5c6d", occurred_at: "2026-12-26T09:50:00Z",
      kind: "exception", type: "System.InvalidOperationException", frames: [{ own: true, symbol: "A.B" }] } }));
    utimesSync(file, new Date(mtime), new Date(mtime));
    return file;
  };
  const crashed = setup();
  const kept = stash(crashed.dir, 0x1a2c, created + 2000000n);
  assert.equal(await crashed.ev.scan(0), 1);
  const [p] = pending(crashed.dir);
  assert.equal(p.report.kind, "signal");
  assert.match(p.report.type, /^0xC000027B:0x[0-9A-F]{8}$/, "the event's inner error");
  assert.deepEqual(p.report.frames[0], { own: true, symbol: "A.B" }, "the managed stack first");
  assert.ok(p.report.frames.slice(1).length >= 1 && p.report.frames.slice(1).every((f) => f.module && Number.isInteger(f.offset)),
    "then the event's module and offset");
  assert.notEqual(p.report.id, "8d6e1c2a-3b4f-4a5e-9c7d-1e2f3a4b5c6d", "the event's report id");
  assert.equal(existsSync(kept), false);

  const lived = setup({ faults: [] });
  const old = stash(lived.dir, 4242, created, NOW - 5 * 60_000);
  const fresh = stash(lived.dir, 4343, created, NOW - 10_000);
  assert.equal(await lived.ev.scan(0), 0);
  assert.equal(existsSync(old), false, "no event after the grace: the process lived on, nothing is sent");
  assert.equal(existsSync(fresh), true, "a fresh one waits for its event");
  assert.deepEqual(pending(lived.dir), []);
});
