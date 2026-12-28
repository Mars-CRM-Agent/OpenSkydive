// The take's poll round (bench/compare-video/lib/poll.js) and the guard on the per-call osascript mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pollRound } from "../bench/compare-video/lib/poll.js";

const TAKE = fileURLToPath(new URL("../bench/compare-video/take.js", import.meta.url));

test("a poll round reads back, samples the frame watch and starts the follower at the take's time", async () => {
  const calls = [];
  const scenario = { readback: async () => { calls.push("readback"); return { pass: true, detail: "ok" }; } };
  const watch = { sample: async (at) => { calls.push(`watch ${at}`); } };
  const follow = { sample: (at) => { calls.push(`follow ${at}`); return Promise.resolve(); } };
  const { rb, readMs } = await pollRound({ scenario, watch, follow, at: 1500, t0: 1000 });
  assert.deepEqual(rb, { pass: true, detail: "ok" });
  assert.ok(Number.isFinite(readMs));
  assert.deepEqual(calls.sort(), ["follow 500", "readback", "watch 500"]);
});

test("a readback that throws is a failed round with its reason, not an error", async () => {
  const scenario = { readback: async () => { throw new Error("app busy"); } };
  const { rb } = await pollRound({ scenario, watch: { sample: async () => {} }, follow: null, at: Date.now(), t0: Date.now() });
  assert.deepEqual(rb, { pass: false, detail: "readback error: app busy" });
});

test("take.js refuses the per-call osascript mode, which is for step-loop.js's control run only", () => {
  const r = spawnSync(process.execPath, [TAKE, "dark-mode", "osd"], { env: { ...process.env, OSD_BENCH_OSA: "spawn" }, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /step-loop\.js/);
});
