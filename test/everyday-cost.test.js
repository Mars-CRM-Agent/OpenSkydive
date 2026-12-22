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
  const c = osdCost(published, rows, index, (f) => traces[f]);
  assert.deepEqual(c.missing_usage, []);
  assert.equal(c.tasks[0].median.recorded_at, at(3), "3000 < 4000 < 6000 input: the 4000 take is the median");
  assert.equal(c.tasks[0].median.output, 50, "output counts reasoning");
  assert.ok(Math.abs(c.tasks[0].median.credits - creditsOf(use(4000, 0, 40))) < 0.01);
});

test("a take without usage leaves the task without a figure and is listed", () => {
  const c = osdCost(published, rows.slice(1), index, (f) => traces[f]);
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
  const cost = { osd: osdCost(published, rows, index, (f) => traces[f]), skydive: skydiveCost({ status: "not_measured", reason: { en: "R-en", "zh-CN": "R-cn", "zh-TW": "R-tw" } }) };
  const d = { scenarios: published.scenarios, cost };
  for (const L of Object.values(EVERYDAY)) {
    const html = costSection(L, d);
    assert.match(html, /id="cost"/);
    assert.ok(html.includes(L.scen["dark-mode"][0]));
    assert.ok(html.includes(L.lang === "en" ? "R-en" : L.lang === "zh-CN" ? "R-cn" : "R-tw"));
  }
  assert.equal(costSection(EVERYDAY.en, { scenarios: [] }), "");
  assert.match(costMarkdown(d).join("\n"), /\| Turn on Dark Mode \| \d+\.\d\d \|/);
});
