#!/usr/bin/env node
// The speed-switch comparison (src/agent/closing.js, merge.js): bench/cost/run.js rows with
// --providers <p>@base,<p>@skip,<p>@merge,<p>@both, summarized per task and side, next to the published
// Skydive take of that task (bench/results/everyday.json). Measured values only: run_ms is the run's
// own wall time from the request to its final event (closing call included), pass is the readback.
//
//   node bench/speedups-ab.js <runs.jsonl> [more.jsonl ...] [--label l] [--json out.json]
//
// Per task and side: runs, passes, median / fastest / slowest seconds, model requests (median), credits
// (median, Flare as production bills it), runs that ended without a closing call, and runs the hosted model
// answered only after retries (counted, never dropped).
import { readFileSync, writeFileSync } from "node:fs";
import { creditsOf } from "./everyday-closing.js";

const SIDES = ["base", "skip", "merge", "both"];
const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
// A run in which the hosted model answered only after retries (its own trace says so): slower for a reason no switch controls.
export const retried = (r) => (r.trace ?? []).some((e) => e.k === "status" && e.state === "retrying");
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);

export function skydiveTakes(file = new URL("./results/everyday.json", import.meta.url)) {
  const j = JSON.parse(readFileSync(file, "utf8"));
  const date = j.tools.find((t) => t.id === "skydive")?.recorded?.join(", ") ?? null;
  return Object.fromEntries(j.scenarios.map((s) => { const r = s.results.find((x) => x.tool === "skydive"); return [s.id, r ? { pass: r.pass, seconds: r.seconds, date } : null]; }));
}

export function summarize(rows, skydive = {}) {
  const tasks = [...new Set(rows.filter((r) => r.side).map((r) => r.scenario))];
  return tasks.map((task) => {
    const sides = Object.fromEntries(SIDES.map((side) => {
      const v = rows.filter((r) => r.scenario === task && r.side === side && !r.error);
      const s = v.map((r) => r.run_ms / 1000);
      return [side, v.length ? {
        runs: v.length, passed: v.filter((r) => r.pass).length,
        median_s: r1(med(s)), fastest_s: r1(Math.min(...s)), slowest_s: r1(Math.max(...s)),
        calls: med(v.map((r) => r.usage?.requests ?? null)), credits: r2(med(v.map((r) => (r.usage ? creditsOf(r.usage) : null)))),
        retried: v.filter(retried).length,
        skipped: v.filter((r) => r.closing_skipped).length,
        errors: rows.filter((r) => r.scenario === task && r.side === side && r.error).length,
      } : { runs: 0, passed: 0, errors: rows.filter((r) => r.scenario === task && r.side === side && r.error).length }];
    }));
    return { task, sides, skydive: skydive[task] ?? null };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const files = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const rows = files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((r) => !flag("--label") || r.label === flag("--label"));
  const out = summarize(rows, skydiveTakes());
  console.log("| task | side | passed | median s | fastest s | slowest s | model calls | credits | no closing call | model retried | Skydive s |\n|---|---|---|---|---|---|---|---|---|---|---|");
  for (const t of out) for (const side of SIDES) {
    const s = t.sides[side];
    if (!s.runs && !s.errors) continue;
    console.log(`| ${t.task} | ${side} | ${s.passed}/${s.runs} | ${s.median_s ?? "-"} | ${s.fastest_s ?? "-"} | ${s.slowest_s ?? "-"} | ${s.calls ?? "-"} | ${s.credits ?? "-"} | ${s.skipped ?? 0} | ${s.retried ?? 0} | ${side === "base" && t.skydive ? `${t.skydive.seconds}${t.skydive.pass ? "" : " (failed)"}` : ""} |`);
  }
  if (flag("--json")) writeFileSync(flag("--json"), JSON.stringify(out, null, 2));
}
