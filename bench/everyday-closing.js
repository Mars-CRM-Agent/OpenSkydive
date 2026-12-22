#!/usr/bin/env node
// The planner's closing call, for the cost section of the everyday-tasks page (bench/everyday-cost.js).
// A recorded take stops the run as soon as the readback passes, so the call in which the planner says it is
// done (its last model call, and any check it makes then) is not in the take's usage. Its size is calibrated
// from runs that reached their own end on the same build: what a run spends after the point where a take stops
// is its credits minus the median credits of that task's stopped takes (where it made more calls than they did). Each point gives credits per
// input token of the closing call (`ratio`) and how much its input grew over the call before (`growth`); a
// stopped take's closing call is then estimated as ratio x (its last input + growth), low and high from the
// smallest and largest point.
//
//   node bench/everyday-closing.js [--runs <once.js runs.jsonl> --traces <their service's traces dir>]
//
// Points: the round's own takes that ended by themselves (bench/results/everyday-cost.json) plus, with
// --runs, full runs of bench/cost/once.js. Writes bench/results/everyday-closing.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { HOSTED, hostedCredits } from "./cost/prices.js";

const ROOT = new URL("../", import.meta.url).pathname;
export const CLOSING_FILE = `${ROOT}bench/results/everyday-closing.json`;
// Credits of a usage sum as production bills Flare: list price x3, cached input at the cached rate, reasoning as output.
export const creditsOf = (u) => hostedCredits(HOSTED.flare.upstream, { input: u.input, cached: u.cached, output: (u.output ?? 0) + (u.reasoning ?? 0) });
const r = (x, n) => (x == null ? null : Math.round(x * 10 ** n) / 10 ** n);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const stats = (xs) => ({ mean: xs.reduce((a, b) => a + b, 0) / xs.length, min: Math.min(...xs), max: Math.max(...xs) });

/** The input tokens of each model turn that has them, from a run's trace events. */
export const turnInputs = (events) => events.filter((e) => e.type === "turn" && Number.isFinite(e.input)).map((e) => e.input);

/** One calibration point, or null when the run made no more calls than the stopped takes. */
export function point({ id, source, run_id, credits, requests, inputs }, stopped) {
  const base = stopped.filter((k) => k.requests < requests);
  if (!base.length || inputs.length < 2) return null;
  const closing = credits - median(base.map((k) => k.credits)), input = inputs.at(-1);
  if (!(closing > 0)) return null;
  return { id, source, run_id, run_credits: r(credits, 3), stopped_median_credits: r(median(base.map((k) => k.credits)), 3), stopped_takes: base.length, extra_calls: requests - median(base.map((k) => k.requests)),
    closing_credits: r(closing, 3), closing_input: input, input_before: inputs.at(-2), ratio: closing / input, growth: input - inputs.at(-2) };
}

export function calibrate(points) {
  const ok = points.filter(Boolean);
  if (!ok.length) return null;
  const ratio = stats(ok.map((p) => p.ratio)), growth = stats(ok.map((p) => p.growth));
  return { points: ok.map((p) => ({ ...p, ratio: r(p.ratio, 6) })), ratio: { mean: r(ratio.mean, 6), min: r(ratio.min, 6), max: r(ratio.max, 6) },
    growth: { mean: Math.round(growth.mean), min: growth.min, max: growth.max } };
}

/**
 * The closing call of task `id`'s stopped take whose last call had `lastInput` input tokens: {credits, low, high, basis}.
 * A task with its own calibration point takes that measured tail; the range still spans the model's.
 */
export function estimate(lastInput, cal, id) {
  if (!cal) return null;
  const low = cal.ratio.min * (lastInput + cal.growth.min), high = cal.ratio.max * (lastInput + cal.growth.max);
  const own = cal.points.filter((p) => p.id === id).map((p) => p.closing_credits);
  const mid = own.length ? median(own) : cal.ratio.mean * (lastInput + cal.growth.mean);
  return { credits: r(mid, 3), low: r(Math.min(low, mid), 3), high: r(Math.max(high, mid), 3), basis: own.length ? "own full run" : "model" };
}

export const loadClosing = () => (existsSync(CLOSING_FILE) ? JSON.parse(readFileSync(CLOSING_FILE, "utf8")) : null);

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2), flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
  const cost = JSON.parse(readFileSync(`${ROOT}bench/results/everyday-cost.json`, "utf8"));
  const stoppedOf = (id) => cost.osd.tasks.find((t) => t.id === id)?.takes.filter((k) => k.ended === "stopped") ?? [];
  const points = cost.osd.tasks.flatMap((t) => t.takes.filter((k) => k.ended === "done").map((k) =>
    point({ id: t.id, source: "round take that ended by itself", run_id: k.run_id, credits: k.credits, requests: k.requests, inputs: k.turn_inputs }, stoppedOf(t.id))));
  if (flag("--runs")) {
    const lines = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const index = lines(`${flag("--traces")}/index.jsonl`);
    for (const row of lines(flag("--runs")).filter((x) => x.usage && !x.error && x.state !== "stopped")) {
      const file = index.find((x) => x.run_id === row.run_id)?.file;
      if (!file) continue;
      const events = lines(`${flag("--traces")}/${file}`);
      if (events.find((e) => e.type === "run_start")?.app_version !== cost.osd.version) continue; // same build as the takes only
      points.push(point({ id: row.scenario, source: "full run (bench/cost/once.js)", run_id: row.run_id, credits: creditsOf(row.usage), requests: row.usage.requests, inputs: turnInputs(events) }, stoppedOf(row.scenario)));
    }
  }
  const cal = calibrate(points);
  if (!cal) throw new Error("no calibration point");
  writeFileSync(CLOSING_FILE, `${JSON.stringify({ schema: "openskydive-everyday-closing/1", version: cost.osd.version, ...cal }, null, 1)}\n`);
  console.log(cal.points.map((p) => `${p.id} (${p.source}): closing ${p.closing_credits} credits, input ${p.closing_input} (+${p.growth})`).join("\n"));
  console.log(`ratio ${cal.ratio.mean} (${cal.ratio.min}-${cal.ratio.max}) credits/token, growth ${cal.growth.mean} (${cal.growth.min}-${cal.growth.max})`);
}
