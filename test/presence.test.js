import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDLE_ENV, IDLE_FILE, WAITS_ENV, WAITS_FILE, idleGateSeconds, idleSeconds, waitUntilIdle, waitsFile } from "../src/presence.js";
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

test("waitUntilIdle waits while the user is active and logs once when it starts and once when it ends", async () => {
  const readings = [2, 10, 65];
  const logs = [];
  const lines = [];
  const slept = [];
  let t = 0;
  await waitUntilIdle(60, { idle: () => readings.shift(), log: (m) => logs.push(m), record: (l) => lines.push(l), sleep: async (ms) => { slept.push(ms); t += ms; }, now: () => t, pollMs: 1000 });
  assert.equal(readings.length, 0);
  assert.equal(logs.length, 2);
  assert.match(logs[0], /someone is using this Mac/);
  assert.match(logs[1], /waited 108 s/);
  assert.deepEqual(slept, [58000, 50000]);
  assert.deepEqual(lines.map((l) => [l.event, l.gate_s, l.idle_s, l.waited_s, l.reason]), [
    ["wait_start", 60, 2, undefined, "input counted as a person's"],
    ["wait_end", 60, 65, 108, "idle long enough"],
  ]);
});

test("waitUntilIdle writes no wait lines when it does not wait, and they go to the state file", async () => {
  const lines = [];
  await waitUntilIdle(60, { idle: () => 61, record: (l) => lines.push(l) });
  assert.deepEqual(lines, []);
  assert.equal(waitsFile({}, "/state"), join("/state", WAITS_FILE));
  assert.equal(waitsFile({ [WAITS_ENV]: "/elsewhere.jsonl" }, "/state"), "/elsewhere.jsonl");
});

test("waitUntilIdle returns at once when the gate is off or idle time is unknown", async () => {
  let calls = 0;
  await waitUntilIdle(0, { idle: () => { calls++; return 0; } });
  assert.equal(calls, 0);
  await waitUntilIdle(60, { idle: () => null, sleep: async () => assert.fail("slept"), record: () => assert.fail("logged") });
  await waitUntilIdle(60, { idle: () => ({ s: null, raw: null, why: "idle time unreadable" }), sleep: async () => assert.fail("slept"), record: () => assert.fail("logged") });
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
