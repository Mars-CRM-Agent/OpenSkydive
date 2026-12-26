import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDLE_ENV, IDLE_FILE, idleGateSeconds, idleSeconds, waitUntilIdle } from "../src/presence.js";
import { listQueue, queueCommand } from "../src/live-queue.js";

const scratch = () => mkdtempSync(join(tmpdir(), "osd-presence-"));

test("idleSeconds reads HIDIdleTime in nanoseconds on macOS and nothing elsewhere", () => {
  const run = () => '    |   "HIDIdleTime" = 87249708000\n';
  assert.equal(idleSeconds({ os: "darwin", run }), 87.249);
  assert.equal(idleSeconds({ os: "darwin", run: () => "" }), null);
  assert.equal(idleSeconds({ os: "darwin", run: () => { throw new Error("no ioreg"); } }), null);
  assert.equal(idleSeconds({ os: "win32", run }), null);
});

test("idleGateSeconds: the env wins, then the host file, else off", () => {
  const dir = scratch();
  assert.equal(idleGateSeconds({ env: {}, dir }), 0);
  writeFileSync(join(dir, IDLE_FILE), "120\n");
  assert.equal(idleGateSeconds({ env: {}, dir }), 120);
  assert.equal(idleGateSeconds({ env: { [IDLE_ENV]: "0" }, dir }), 0);
  assert.equal(idleGateSeconds({ env: { [IDLE_ENV]: "30" }, dir }), 30);
  assert.equal(idleGateSeconds({ env: { [IDLE_ENV]: "soon" }, dir }), 0);
});

// Mainline tests of the plain rule, unchanged but for keeping the gate's log and record out of the host.
const quiet = { record: () => {}, entries: () => [], mode: "main" };

test("waitUntilIdle waits while the user is active and logs once", async () => {
  const readings = [2, 10, 65];
  const logs = [];
  const slept = [];
  await waitUntilIdle(60, { ...quiet, idle: () => readings.shift(), log: (m) => logs.push(m), sleep: async (ms) => slept.push(ms), pollMs: 1000 });
  assert.equal(readings.length, 0);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /someone is using this Mac/);
  assert.deepEqual(slept, [58000, 50000]);
});

test("waitUntilIdle returns at once when the gate is off or idle time is unknown", async () => {
  let calls = 0;
  await waitUntilIdle(0, { ...quiet, idle: () => { calls++; return 0; } });
  assert.equal(calls, 0);
  await waitUntilIdle(60, { ...quiet, idle: () => null, sleep: async () => assert.fail("slept") });
});

test("queue --app waits for the presence gate before it approves or starts any app", async () => {
  const dir = scratch();
  const approvals = join(scratch(), "approvals.json");
  const order = [];
  const code = await queueCommand(["--app", "com.example.app", "--", process.execPath, "-e", "process.exit(0)"], {
    dir, approvals, os: { appId: (id) => id }, launch: (id) => order.push(`launch ${id}`),
    idleGate: () => 120, untilIdle: async (s) => order.push(`idle ${s}`),
  });
  assert.equal(code, 0);
  assert.deepEqual(order, ["idle 120", "launch com.example.app"]);
  assert.deepEqual(listQueue(dir), []);
});

test("queue without --app never waits for the presence gate", async () => {
  const dir = scratch();
  const code = await queueCommand(["--", process.execPath, "-e", "process.exit(0)"], { dir, idleGate: () => 120, untilIdle: async () => assert.fail("gated") });
  assert.equal(code, 0);
});
