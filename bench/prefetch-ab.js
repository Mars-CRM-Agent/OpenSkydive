#!/usr/bin/env node
// The frame-prefetch A/B (src/agent/prefetch.js): bench/cost/run.js rows with --providers <p>@off,<p>@on,
// summarized per task and side. Real task times: run_ms is the run's own wall time, from the request to
// its final event (closing call included); pass is the scenario's readback.
//
//   node bench/prefetch-ab.js <runs.jsonl> [more.jsonl ...] [--label ab-shots] [--json out.json]
//
// Per task and side: runs, passes, median / fastest / slowest seconds, KiB sent to the model (the exact
// upload measure: screenshots dominate it), screenshot observes, credits (Flare as production
// bills it, bench/everyday-closing.js), CPU seconds of the helper and service, prefetch counters. The
// verdict per task compares medians: "faster" / "slower" beyond 3 %, else "same"; fewer passes is "worse".
import { readFileSync, writeFileSync } from "node:fs";
import { creditsOf } from "./everyday-closing.js";

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const files = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const label = flag("--label");
const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const sum = (a) => a.reduce((x, y) => x + (y ?? 0), 0);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// Screenshots a run took: tool events whose timing says a picture was read (timing.shot, or image_ms > 0
// in traces from before it: a served prefetch frame can read in 0 ms, so there it is a lower bound).
export function shots(row) {
  let n = 0;
  for (const e of row.trace ?? []) if (e.k === "tool" && (e.timing?.shot || e.timing?.image_ms > 0)) n++;
  return n;
}

export function summarize(rows) {
  const by = new Map();
  for (const r of rows) {
    if (r.error || r.prefetch == null) continue;
    const k = `${r.scenario}|${r.prefetch ? "on" : "off"}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  const tasks = [...new Set(rows.filter((r) => !r.error).map((r) => r.scenario))];
  return tasks.map((task) => {
    const side = (on) => {
      const v = by.get(`${task}|${on ? "on" : "off"}`) ?? [];
      const s = v.map((r) => r.run_ms / 1000);
      if (!v.length) return { runs: 0, passed: 0 };
      const pf = v.map((r) => r.prefetch_stats).filter(Boolean);
      return {
        runs: v.length, passed: v.filter((r) => r.pass).length,
        median_s: r1(med(s)), fastest_s: r1(Math.min(...s)), slowest_s: r1(Math.max(...s)),
        turns: med(v.map((r) => r.turns)), shots: r1(med(v.map(shots))), kib_sent: r1(med(v.map((r) => (r.usage?.bytes ?? 0) / 1024))),
        credits: med(v.map((r) => (r.usage ? creditsOf(r.usage) : null)))?.toFixed(2) ?? null, cpu_s: r1(med(v.map((r) => r.cpu_s))),
        ...(pf.length && { prefetch: { samples: sum(pf.map((p) => p.samples)), served: sum(pf.map((p) => p.served)), unchanged: sum(pf.map((p) => p.unchanged)), fresh: sum(pf.map((p) => p.fresh + p.unsettled + p.stale + p.early)), sample_s: r1(sum(pf.map((p) => p.sample_ms)) / 1000), peak_kib: Math.round(Math.max(...pf.map((p) => p.peak_bytes)) / 1024) } }),
      };
    };
    const off = side(false), on = side(true);
    const change = off.median_s && on.median_s ? (on.median_s - off.median_s) / off.median_s : null;
    const verdict = on.passed / (on.runs || 1) < off.passed / (off.runs || 1) ? "worse (fewer passes)" : change == null ? "-" : change < -0.03 ? "faster" : change > 0.03 ? "slower" : "same";
    return { task, off, on, change_pct: change == null ? null : Math.round(change * 1000) / 10, verdict };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((r) => !label || r.label === label);
  const out = summarize(rows);
  const line = (t, s) => `${s.passed}/${s.runs} | ${s.median_s} | ${s.fastest_s} | ${s.slowest_s} | ${s.shots} | ${s.kib_sent} | ${s.credits} | ${s.cpu_s}`;
  console.log("| task | side | passed | median s | fastest s | slowest s | screenshots | KiB sent | credits | CPU s |\n|---|---|---|---|---|---|---|---|---|---|");
  for (const t of out) for (const k of ["off", "on"]) console.log(`| ${t.task} | ${k} | ${line(t, t[k])} |`);
  for (const t of out) console.log(`${t.task}: ${t.change_pct}% ${t.verdict}${t.on.prefetch ? ` (prefetch ${JSON.stringify(t.on.prefetch)})` : ""}`);
  if (flag("--json")) writeFileSync(flag("--json"), JSON.stringify(out, null, 2));
}
