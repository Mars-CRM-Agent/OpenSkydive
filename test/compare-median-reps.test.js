import { test } from "node:test";
import assert from "node:assert/strict";
import { medianOfReps } from "../bench/compare-video/lib/results.js";
import { dataset } from "../bench/site-everyday.js";

const row = (scenario, pass, ms, at) => ({ scenario, tool: "osd", pass, ms, started_at: at, file: "x.mov" });

test("medianOfReps keeps the median take, never the fastest, and lists every repetition", () => {
  const kept = medianOfReps([
    { "dark-mode": { osd: row("dark-mode", true, 4100, "a") } },
    { "dark-mode": { osd: row("dark-mode", true, 2100, "b") } },
    { "dark-mode": { osd: row("dark-mode", true, 1600, "c") } },
  ]);
  assert.equal(kept["dark-mode"].osd.ms, 2100);
  assert.deepEqual(kept["dark-mode"].osd.reps.map((r) => r.ms), [4100, 2100, 1600]);
});

test("medianOfReps counts a FAIL as slower than any pass", () => {
  const kept = medianOfReps([
    { reminder: { osd: row("reminder", false, 10000, "a") } },
    { reminder: { osd: row("reminder", true, 90000, "b") } },
    { reminder: { osd: row("reminder", true, 3000, "c") } },
  ]);
  assert.equal(kept.reminder.osd.ms, 90000);
  assert.equal(kept.reminder.osd.pass, true);
});

test("dataset states the takes per tool and lists a round's takes on the kept row", () => {
  const take = { take: "dark-mode-osd", scenario: "dark-mode", tool: "osd", pass: true, ms: 2100, timeout_s: 180, readback: "x",
    version: "0.1.38", model: "m", started_at: "2026-12-22T00:00:00Z", round: 9,
    reps: [{ pass: true, ms: 4100, started_at: "a" }, { pass: true, ms: 2100, started_at: "b" }, { pass: true, ms: 1600, started_at: "c" }] };
  const sum = { round: 9, date: "2026-12-22", scenarios: ["dark-mode"], instructions: { "dark-mode": "a" }, results: [take],
    history: [{ round: 9, passes: 1, takes: 1, reps: 3, versions: ["0.1.38"], models: ["m"], results: { "dark-mode": { pass: true, ms: 2100 } } }],
    discarded: [], environment: {} };
  const d = dataset(sum, {}, "https://media/", {});
  assert.deepEqual(d.method.takes_per_tool_and_task, { osd: 3, skydive: 1, freefall: 1 });
  assert.deepEqual(d.results[0].takes_in_round.map((x) => x.seconds), [4.1, 2.1, 1.6]);
  assert.equal(d.openskydive_history[0].takes_per_task, 3);
  assert.match(d.summary, /OpenSkydive 3 times/);
});
