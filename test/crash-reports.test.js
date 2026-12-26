import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { CrashReports, MAX_KEPT } from "../src/telemetry/crashes.js";
import { frame, report, envelope } from "../src/telemetry/crash-wire.js";
import { AccountStore } from "../src/account/store.js";

const ENV = { platform: "macos", channel: "testing", app_version: "0.1.48", build: "1234", os_version: "27.2.1 (26B131)", arch: "arm64" };

function kit({ token = "osd_test", usage_log, statuses = [200], status = { accepting: true, max_reports: 10 }, events = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osd-crash-"));
  const store = new AccountStore(join(dir, "account.json"));
  store.save({ ...(token && { token }), account: { user_id: "u1" }, ...(usage_log !== undefined && { usage_log }) });
  const account = { store, get token() { return store.load().token ?? null; }, api: { base: "https://example.invalid" } };
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith("/status")) {
      if (status === "throw") throw new Error("offline");
      if (typeof status === "number") return { ok: false, status, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => status };
    }
    const s = statuses.length > 1 ? statuses.shift() : statuses[0];
    if (s === "throw") throw new Error("offline");
    const n = init.body ? JSON.parse(init.body).reports.length : 0;
    return { ok: s === 200, status: s, json: async () => (s === 200 ? { accepted: n, duplicates: 0 } : { error: "invalid_field", field: "reports.0.type" }) };
  };
  const crashes = new CrashReports({ account, dir: join(dir, "crash-reports"), deps: { fetch, events } });
  return { dir, store, crashes, calls, pending: join(dir, "crash-reports", "pending") };
}

function pend(k, { extra = {}, at = new Date().toISOString(), id = randomUUID() } = {}) {
  mkdirSync(k.pending, { recursive: true });
  const r = { ...ENV, report: { id, occurred_at: at, kind: "signal", type: "EXC_BAD_ACCESS",
    frames: [{ own: true, module: "OpenSkydive", image_id: "3D240C4C-853D-307A-86A9-237763E44C8A", offset: 6876 }] }, ...extra };
  writeFileSync(join(k.pending, `${id}.json`), JSON.stringify(r));
  return id;
}

const left = (k) => (existsSync(k.pending) ? readdirSync(k.pending).length : 0);

test("crash wire: frames are normalised by the contract's client rules", () => {
  assert.deepEqual(frame({ own: false, module: "/usr/lib/system/libdyld.dylib", offset: 12 }), { own: false, module: "libdyld.dylib", offset: 12 });
  assert.deepEqual(frame({ own: true, module: "OpenSkydive.dll", image_id: "{AB-12}", symbol: "A.B.C()", file: "C:\\src\\App.cs", line: 7 }),
    { own: true, module: "OpenSkydive.dll", image_id: "AB-12", symbol: "A.B.C()", file: "App.cs", line: 7 });
  // A symbol outside its alphabet is dropped; the frame lives on with module + offset, or is dropped.
  assert.deepEqual(frame({ own: true, module: "m", offset: 1, symbol: 'say("hi")' }), { own: true, module: "m", offset: 1 });
  assert.equal(frame({ own: true, symbol: "a/b" }), null);
  assert.equal(frame({ module: "m", offset: 1 }), null); // own is required
  assert.equal(frame({ own: true, module: "m", offset: 1, file: "notes.txt" }).file, undefined);
  assert.equal(report({ id: randomUUID(), occurred_at: new Date().toISOString(), kind: "exception", type: "List`1", frames: [{ own: true, symbol: "x" }] }).type, "List_1");
  assert.equal(report({ id: randomUUID(), occurred_at: "2020-01-01T00:00:00Z", kind: "signal", type: "SIGABRT", frames: [{ own: true, symbol: "x" }] }), null);
  assert.equal(envelope({ ...ENV, platform: "ios" }), null);
});

test("crash reports: sent once, then deleted; the body holds only allowlisted fields", async () => {
  const k = kit();
  const id = pend(k, { extra: { message: "secret", path: "/Users/alice" } });
  const r = await k.crashes.drain();
  assert.deepEqual(r, { sent: 1, duplicates: 0 });
  assert.equal(left(k), 0);
  const post = k.calls.find((c) => c.init.method === "POST");
  assert.equal(post.url, "https://example.invalid/api/openskydive/crash-reports");
  assert.equal(post.init.headers.authorization, "Bearer osd_test");
  assert.deepEqual(Object.keys(post.body).sort(), ["app_version", "arch", "build", "channel", "os_version", "platform", "reports"]);
  assert.deepEqual(Object.keys(post.body.reports[0]).sort(), ["frames", "id", "kind", "occurred_at", "type"]);
  assert.equal(post.body.reports[0].id, id);
  assert.ok(!JSON.stringify(post.body).includes("secret") && !JSON.stringify(post.body).includes("alice"));
  assert.ok(existsSync(join(k.dir, "crash-reports", "enabled")));
});

test("crash reports: signed out or the usage log off, nothing is kept or captured", async () => {
  for (const opts of [{ token: null }, { usage_log: false }]) {
    const k = kit(opts);
    pend(k);
    await k.crashes.drain();
    assert.equal(left(k), 0);
    assert.equal(k.calls.length, 0);
    assert.equal(existsSync(join(k.dir, "crash-reports", "enabled")), false, "the apps capture nothing new");
  }
  // Turned off later: sync removes the marker and the pending reports.
  const k = kit();
  pend(k);
  k.crashes.sync();
  k.store.update({ usage_log: false });
  k.crashes.sync();
  assert.equal(left(k), 0);
  assert.equal(existsSync(join(k.dir, "crash-reports", "enabled")), false);
});

test("crash reports: the server's switch off, or no such route, deletes pending reports", async () => {
  for (const status of [{ accepting: false, max_reports: 10 }, 401, 403, 404]) {
    const k = kit({ status });
    pend(k);
    await k.crashes.drain();
    assert.equal(left(k), 0, `status ${JSON.stringify(status)}`);
    assert.equal(k.calls.filter((c) => c.init.method === "POST").length, 0);
  }
});

test("crash reports: offline, 408, 429 or 5xx keeps them for the next start, without a loop", async () => {
  for (const status of ["throw", 408, 429, 503]) {
    const k = kit({ status });
    pend(k);
    await k.crashes.drain();
    await k.crashes.drain(); // the same run does not try again
    assert.equal(left(k), 1);
    assert.equal(k.calls.length, 1);
  }
  for (const s of ["throw", 401, 429, 500]) {
    const k = kit({ statuses: [s] });
    pend(k);
    await k.crashes.drain();
    assert.equal(left(k), 1, `upload ${s}`);
  }
});

test("crash reports: a 400 drops the batch; ten per request; at most fifty kept", async () => {
  const bad = kit({ statuses: [400] });
  pend(bad);
  await bad.crashes.drain();
  assert.equal(left(bad), 0);

  const k = kit();
  for (let i = 0; i < 23; i++) pend(k);
  pend(k, { extra: { platform: "windows", arch: "x86_64" } });
  const r = await k.crashes.drain();
  assert.equal(r.sent, 24);
  const posts = k.calls.filter((c) => c.init.method === "POST").map((c) => c.body);
  assert.deepEqual(posts.map((p) => p.reports.length).sort((a, b) => a - b), [1, 3, 10, 10]);

  const many = kit({ status: "throw" });
  for (let i = 0; i < MAX_KEPT + 5; i++) pend(many);
  const old = pend(many);
  utimesSync(join(many.pending, `${old}.json`), new Date(Date.now() - 31 * 86_400_000), new Date(Date.now() - 31 * 86_400_000));
  await many.crashes.drain();
  assert.equal(left(many), MAX_KEPT);
  assert.equal(existsSync(join(many.pending, `${old}.json`)), false);
});

test("crash reports: event-log crashes are read from the time collection was turned on, once per app launch", async () => {
  const scans = [];
  let due = true;
  const events = { due: () => due, scan: async (since) => { scans.push(since); due = false; pend(k); return 1; } };
  const k = kit({ events });
  assert.equal((await k.crashes.send()).sent, 1);
  assert.equal(scans.length, 1);
  assert.ok(Math.abs(scans[0] - Date.now()) < 5000, "since the marker was written");
  await k.crashes.send();
  assert.equal(scans.length, 1, "no new launch, no new scan");
  const off = kit({ token: null, events });
  due = true;
  await off.crashes.send();
  assert.equal(scans.length, 1, "never read while collection is off");
});
