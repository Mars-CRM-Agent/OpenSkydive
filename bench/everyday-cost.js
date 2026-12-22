#!/usr/bin/env node
// Cost per task on the everyday-tasks page (bench/site-everyday.js): what each of the 10 tasks cost.
//
//   node bench/everyday-cost.js --traces <dir> --takes <results.json>... [--skydive <file>] [--render]
//
// OpenSkydive: every take of the newest round is a run of the built-in planner on a bench service whose
// traces folder (OPENSKYDIVE_TRACES_DIR) keeps, in each run's `final` line, the usage every model call
// reported. A take (a row of a round's results.json, listed in everyday.json `takes_in_round`) is matched
// to its run by instruction and time; its credits follow production billing (bench/cost/prices.js). The
// task's figure is its median take by credits, of the takes the page counts.
// Skydive: its share of the ChatGPT plan's weekly limit, read before and after whole batches of takes
// (bench/results/everyday-skydive.json, `--skydive`), at US$200 a month / 4.28 weeks; without a valid
// reading it is marked not measured with the reason in that file. Freefall keeps no token counts.
// Writes bench/results/everyday-cost.json; --render then puts it into everyday.json/.md and the overview
// pages (bench/site-everyday-cost.js), without the round's raw takes.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { STARTER } from "./cost/prices.js";
import { creditsOf, estimate, loadClosing, turnInputs } from "./everyday-closing.js";

const ROOT = new URL("../", import.meta.url).pathname;
export const COST_FILE = `${ROOT}bench/results/everyday-cost.json`;
export const SKYDIVE_FILE = `${ROOT}bench/results/everyday-skydive.json`;
const PUBLISHED = `${ROOT}bench/results/everyday.json`;
export const PLAN = { usd_per_month: 200, weeks_per_month: 4.28 };
export const USD_PER_WEEKLY_POINT = PLAN.usd_per_month / PLAN.weeks_per_month / 100; // one percentage point of the weekly limit
const USD_PER_CREDIT = STARTER.usd / STARTER.credits;
const r = (x, n) => (x == null ? null : Math.round(x * 10 ** n) / 10 ** n);
const lines = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

// Usage of one take, from the trace of the run it started: {run_id, trace, usage} or null.
export function runOf(take, index, readTrace) {
  const t0 = Date.parse(take.started_at), end = t0 + ((take.duration_s ?? take.timeout_s ?? 180) + 30) * 1000;
  const hit = index.filter((x) => x.instruction === take.instruction && Date.parse(x.at) >= t0 - 1000 && Date.parse(x.at) <= end);
  if (hit.length !== 1) return null;
  const events = readTrace(hit[0].file), start = events.find((e) => e.type === "run_start"), fin = events.find((e) => e.type === "final");
  if (!fin?.usage || !/^openskydive-cloud/.test(start?.provider ?? "")) return null;
  return { run_id: hit[0].run_id, trace: hit[0].file, model: start.model, version: start.app_version, usage: fin.usage, ended: hit[0].outcome, turn_inputs: turnInputs(events) };
}

export { creditsOf };

// A stopped take's closing call (bench/everyday-closing.js) is added to the measured credits as an estimate.
export function osdCost(published, rows, index, readTrace, closing = loadClosing()) {
  const tasks = published.results.filter((x) => x.tool === "osd").map((p) => {
    const takes = (p.takes_in_round ?? [{ pass: p.pass, seconds: p.seconds, recorded_at: p.recorded_at }]).map((k) => {
      const row = rows.find((x) => x.tool === "osd" && x.scenario === p.scenario_id && x.started_at === k.recorded_at);
      const run = row && runOf(row, index, readTrace);
      if (!run) return { recorded_at: k.recorded_at, pass: k.pass, usage: null };
      const u = run.usage, credits = creditsOf(u);
      return { recorded_at: k.recorded_at, pass: k.pass, seconds: k.seconds, run_id: run.run_id, trace: run.trace, model: run.model, version: run.version,
        requests: u.requests, input: u.input, cached: u.cached, output: u.output, reasoning: u.reasoning, credits: r(credits, 3), ended: run.ended, turn_inputs: run.turn_inputs };
    });
    const known = takes.filter((k) => k.credits != null).sort((a, b) => a.credits - b.credits);
    const m = known.length === takes.length ? known[(known.length - 1) >> 1] : null;
    const est = m && m.ended !== "done" ? estimate(m.turn_inputs.at(-1) ?? m.input, closing, p.scenario_id) : null;
    const add = (x) => r(m.credits + (x ?? 0), 2);
    return { id: p.scenario_id, takes, median: m && { recorded_at: m.recorded_at, ended: m.ended, requests: m.requests, input: m.input, cached: m.cached,
      output: m.output + m.reasoning, credits: r(m.credits, 2), usd: r(m.credits * USD_PER_CREDIT, 4), closing: est,
      with_closing: { credits: add(est?.credits), low: add(est?.low), high: add(est?.high), usd: r(add(est?.credits) * USD_PER_CREDIT, 4) } } };
  });
  const missing = tasks.flatMap((t) => t.takes.filter((k) => k.credits == null).map((k) => `${t.id}@${k.recorded_at}`));
  const med = tasks.filter((t) => t.median).map((t) => t.median);
  return { version: published.tools.find((t) => t.id === "osd").versions.join(", "), model: published.tools.find((t) => t.id === "osd").models.join(", "),
    takes_per_task: published.metrics.osdReps, missing_usage: missing, tasks,
    total: sums(med, 1), mean_per_task: sums(med, med.length), closing_calibration: closing && { ratio: closing.ratio, growth: closing.growth, points: closing.points.length },
    price: { credits_basis: "list price x3 of the hosted model's upstream, cached input at the cached rate, reasoning tokens as output (production billing since 2026-12-21); a call's 0.001-credit round-up is left out",
      usd_per_credit: r(USD_PER_CREDIT, 6), starter: STARTER } };
}

// Measured, estimated and combined credits of the median takes, summed (n = 1) or averaged (n = their count).
function sums(med, n) {
  const sum = (f) => med.reduce((a, m) => a + (f(m) ?? 0), 0) / n;
  const all = sum((m) => m.with_closing.credits);
  return { credits: r(sum((m) => m.credits), 2), usd: r(sum((m) => m.credits) * USD_PER_CREDIT, 4), closing_estimate: r(sum((m) => m.closing?.credits), 2),
    with_closing: { credits: r(all, 2), low: r(sum((m) => m.with_closing.low), 2), high: r(sum((m) => m.with_closing.high), 2), usd: r(all * USD_PER_CREDIT, 4) } };
}

// Skydive's share of the weekly limit, from valid batches only: the readings are whole percent, so the
// share of N tasks that moved the meter by D points lies in (D - 1, D + 1) points.
export function skydiveCost(s) {
  if (!s) return { status: "not_measured", reason: null };
  const ok = (s.batches ?? []).filter((b) => b.valid);
  if (s.status !== "measured" || !ok.length) return { status: "not_measured", reason: s.reason ?? null, batches: s.batches ?? [] };
  const n = ok.reduce((a, b) => a + b.tasks, 0), d = ok.reduce((a, b) => a + (b.used_after - b.used_before), 0);
  const per = (pts) => ({ weekly_percent: r(pts / n, 3), usd: r((pts / n) * USD_PER_WEEKLY_POINT, 3) });
  return { status: "measured", per_task: s.per_task ?? "batch average", tasks: n, points: d, batches: s.batches, plan: PLAN,
    usd_per_weekly_point: r(USD_PER_WEEKLY_POINT, 4), estimate: per(d), low: per(Math.max(0, d - 1)), high: per(d + 1), note: s.note ?? null };
}

export function costData({ published, rows, index, readTrace, skydive, date }) {
  return { schema: "openskydive-everyday-cost/1", measured: date, osd: osdCost(published, rows, index, readTrace), skydive: skydiveCost(skydive),
    freefall: { status: "not_measured", reason: "Freefall keeps no token counts in its logs (history.json and brain logs hold step timings only), and it bills the user's own Gemini key." } };
}

export const loadCost = () => (existsSync(COST_FILE) ? JSON.parse(readFileSync(COST_FILE, "utf8")) : null);

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2), flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
  const published = JSON.parse(readFileSync(PUBLISHED, "utf8"));
  const sky = flag("--skydive") ?? SKYDIVE_FILE;
  const skydive = existsSync(sky) ? JSON.parse(readFileSync(sky, "utf8")) : null;
  let c;
  if (flag("--traces")) {
    const dir = flag("--traces"), takes = [];
    for (let j = args.indexOf("--takes") + 1; j > 0 && j < args.length && !args[j].startsWith("--"); j++) takes.push(args[j]);
    const rows = takes.flatMap((f) => JSON.parse(readFileSync(f, "utf8")));
    c = costData({ published, rows, index: lines(`${dir}/index.jsonl`), readTrace: (f) => lines(`${dir}/${f}`), skydive, date: published.date_modified });
  } else {
    c = loadCost();
    if (!c) throw new Error("no bench/results/everyday-cost.json yet: give --traces <dir> --takes <results.json>...");
    c.skydive = skydiveCost(skydive);
  }
  if (c.osd.missing_usage.length) console.error(`no usage for ${c.osd.missing_usage.join(", ")}: rerun those takes`);
  writeFileSync(COST_FILE, `${JSON.stringify(c, null, 1)}\n`);
  console.log(c.osd.tasks.map((t) => `${t.id} ${t.median?.credits ?? "?"} + ${t.median?.closing?.credits ?? 0} = ${t.median?.with_closing.credits} cr [${t.takes.map((k) => `${k.credits}${k.ended === "done" ? "*" : ""}`).join(", ")}]`).join("\n"));
  console.log(`OpenSkydive: ${c.osd.mean_per_task.credits} measured + ${c.osd.mean_per_task.closing_estimate} estimated = ${c.osd.mean_per_task.with_closing.credits} credits a task; Skydive: ${c.skydive.status}`);
  if (args.includes("--render")) (await import("./site-everyday-cost.js")).render(c);
}
