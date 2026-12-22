import { test } from "node:test";
import assert from "node:assert/strict";
import { creditsOf, osdCost, runOf, skydiveCost, USD_PER_WEEKLY_POINT } from "../bench/everyday-cost.js";
import { costMarkdown, costSection } from "../bench/site-everyday-cost.js";
import { EVERYDAY } from "../bench/site-strings-everyday.js";

// One task with three takes, each the run of a trace whose final line carries the usage.
const at = (s) => `2026-12-22T0${s}:00:00.000Z`;
const use = (input, cached, output) => ({ requests: 1, reported: 1, input, cached, output, reasoning: 10 });
const runs = [[1, use(3000, 0, 50)], [2, use(6000, 1000, 90)], [3, use(4000, 0, 40)]];
const index = runs.map(([h]) => ({ run_id: `r${h}`, at: at(h).replace(":00.000", ":05.000"), instruction: "Turn on Dark Mode.", file: `f${h}` }));
const traces = Object.fromEntries(runs.map(([h, u]) => [`f${h}`, [{ type: "run_start", provider: "openskydive-cloud", model: "Mars-2.0 Flare", app_version: "0.1.38" }, { type: "final", usage: u }]]));
const rows = runs.map(([h]) => ({ tool: "osd", scenario: "dark-mode", instruction: "Turn on Dark Mode.", started_at: at(h), duration_s: 10 }));
const published = { results: [{ tool: "osd", scenario_id: "dark-mode", takes_in_round: runs.map(([h]) => ({ pass: true, seconds: 2, recorded_at: at(h) })) }],
  tools: [{ id: "osd", versions: ["0.1.38"], models: ["Mars-2.0 Flare (low)"] }], metrics: { osdReps: 3 }, scenarios: [{ id: "dark-mode", title: "Turn on Dark Mode" }] };

test("a take is matched to its run by instruction and time, and the task keeps its median take by credits", () => {
  assert.equal(runOf(rows[0], index, (f) => traces[f]).run_id, "r1");
  assert.equal(runOf({ ...rows[0], instruction: "other" }, index, (f) => traces[f]), null);
  const c = osdCost(published, rows, index, (f) => traces[f], null);
  assert.deepEqual(c.missing_usage, []);
  assert.equal(c.tasks[0].median.recorded_at, at(3), "3000 < 4000 < 6000 input: the 4000 take is the median");
  assert.equal(c.tasks[0].median.output, 50, "output counts reasoning");
  assert.ok(Math.abs(c.tasks[0].median.credits - creditsOf(use(4000, 0, 40))) < 0.01);
});

test("a take without usage leaves the task without a figure and is listed", () => {
  const c = osdCost(published, rows.slice(1), index, (f) => traces[f], null);
  assert.equal(c.tasks[0].median, null);
  assert.deepEqual(c.missing_usage, [`dark-mode@${at(1)}`]);
});

test("Skydive's weekly share carries the rounding of whole-percent readings", () => {
  assert.equal(skydiveCost(null).status, "not_measured");
  const voided = skydiveCost({ status: "measured", batches: [{ valid: false, tasks: 10, used_before: 1, used_after: 9 }] });
  assert.equal(voided.status, "not_measured", "only valid batches count");
  const s = skydiveCost({ status: "measured", batches: [{ valid: true, tasks: 10, used_before: 12, used_after: 15 }, { valid: true, tasks: 10, used_before: 15, used_after: 18 }] });
  assert.deepEqual([s.tasks, s.points, s.estimate.weekly_percent, s.low.weekly_percent, s.high.weekly_percent], [20, 6, 0.3, 0.25, 0.35]);
  assert.ok(Math.abs(s.estimate.usd - 0.3 * USD_PER_WEEKLY_POINT) < 0.001);
});

test("the cost section names every task in each language and says when Skydive is not measured", () => {
  const cost = { osd: osdCost(published, rows, index, (f) => traces[f], null), skydive: skydiveCost({ status: "not_measured", reason: { en: "R-en", "zh-CN": "R-cn", "zh-TW": "R-tw" } }) };
  const d = { scenarios: published.scenarios, cost };
  for (const L of Object.values(EVERYDAY)) {
    const html = costSection(L, d);
    assert.match(html, /id="cost"/);
    assert.ok(html.includes(L.scen["dark-mode"][0]));
    assert.ok(html.includes(L.lang === "en" ? "R-en" : L.lang === "zh-CN" ? "R-cn" : "R-tw"));
  }
  assert.equal(costSection(EVERYDAY.en, { scenarios: [] }), "");
  assert.match(costMarkdown(d).join("\n"), /\| Turn on Dark Mode \| \d+\.\d\d/);
});

test("the closing call is calibrated from runs that reached their own end, and a task with its own run uses it", async () => {
  const { calibrate, estimate, point } = await import("../bench/everyday-closing.js");
  const stopped = [{ requests: 1, credits: 1.5 }, { requests: 1, credits: 1.4 }, { requests: 1, credits: 1.6 }];
  assert.equal(point({ id: "a", credits: 1.5, requests: 1, inputs: [3000] }, stopped), null, "no more calls than the stopped takes: no point");
  const p = point({ id: "a", credits: 3.5, requests: 2, inputs: [3000, 3100] }, stopped);
  assert.deepEqual([p.closing_credits, p.closing_input, p.growth, p.extra_calls], [2, 3100, 100, 1]);
  const cal = calibrate([p, point({ id: "b", credits: 2.5, requests: 2, inputs: [3000, 3300] }, stopped)]);
  assert.equal(cal.points.length, 2);
  const own = estimate(3000, cal, "a"), model = estimate(3000, cal, "c");
  assert.equal(own.credits, 2, "task a's own full run");
  assert.equal(own.basis, "own full run");
  assert.equal(model.basis, "model");
  assert.ok(model.low <= model.credits && model.credits <= model.high);
  assert.equal(estimate(3000, null, "a"), null);
});

test("a stopped median take gets the estimate added; a take that ended by itself does not", () => {
  const cal = { ratio: { mean: 0.0005, min: 0.0004, max: 0.0006 }, growth: { mean: 100, min: 50, max: 150 }, points: [] };
  const c = osdCost(published, rows, index, (f) => traces[f], cal);
  const m = c.tasks[0].median;
  assert.equal(m.closing.basis, "model");
  assert.equal(m.with_closing.credits, Math.round((m.credits + m.closing.credits) * 100) / 100);
  const ended = Object.fromEntries(Object.entries(traces));
  const doneIndex = index.map((x) => ({ ...x, outcome: "done" }));
  assert.equal(osdCost(published, rows, doneIndex, (f) => ended[f], cal).tasks[0].median.closing, null);
});
