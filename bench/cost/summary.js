#!/usr/bin/env node
// Summary of bench/cost runs: per label x provider, success, tokens and calls per active minute,
// and what CNY 10 buys.
//
//   node bench/cost/summary.js [--in <runs.jsonl>] [--out <summary.json>]
//
// Active minute = a run's wall time (POST to the run's end), so a slow model is not made cheap by
// spreading the same tokens over more minutes: CNY per successful task is the first column to read.
// Failed calls, the waits before their retries and hung requests are taken out (outage.js), reported as outage_s.
// Own-key cost: the vendor's list price (DeepSeek at its peak rate), cached tokens at the cache price.
// Hosted (ember, flare, blaze): credits at list x3 with cached input billed at the cached rate
// (production OPENSKYDIVE_CACHE_BILLING=on since 2026-12-21), plus full-priced for comparison; CNY at the Starter rate.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { outageMs, stallMs } from "./outage.js";
import { CNY_PER_CREDIT, HOSTED, costCny, hostedCredits } from "./prices.js";

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const input = flag("--in", fileURLToPath(new URL("./results/runs.jsonl", import.meta.url)));
const rows = readFileSync(input, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.label !== "smoke" && r.label !== "rec");
const sum = (xs) => xs.reduce((a, b) => a + (b ?? 0), 0);
const med = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };
const r2 = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Number(x.toFixed(d)));

export function summarize(list) {
  const groups = new Map();
  for (const r of list) {
    const k = `${r.label}|${r.provider}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups.entries()].map(([k, all]) => {
    const [label, provider] = k.split("|");
    const rs = all.filter((r) => !r.error);
    const model = rs[0]?.model ?? all[0].model;
    const hosted = HOSTED[provider];
    const upstream = hosted?.upstream ?? model;
    const u = { input: sum(rs.map((r) => r.usage?.input)), cached: sum(rs.map((r) => r.usage?.cached)), output: sum(rs.map((r) => (r.usage?.output ?? 0) + (r.usage?.thoughts ?? 0))), requests: sum(rs.map((r) => r.usage?.requests)), bytes: sum(rs.map((r) => r.usage?.bytes)) };
    const outage = sum(rs.map((r) => outageMs(r.trace))) + stallMs(rs.map((r) => r.trace));
    const minutes = (sum(rs.map((r) => r.run_ms)) - outage) / 60000;
    const passes = rs.filter((r) => r.pass).length;
    const own = costCny(upstream, u);
    const credits = hosted ? hostedCredits(upstream, u) : null;
    const creditsFull = hosted ? hostedCredits(upstream, u, { cachedAsFull: true }) : null;
    const yuan = hosted ? credits * CNY_PER_CREDIT : own;
    const perScenario = Object.fromEntries([...new Set(rs.map((r) => r.scenario))].map((s) => { const x = rs.filter((r) => r.scenario === s); return [s, `${x.filter((r) => r.pass).length}/${x.length}`]; }));
    return {
      label, provider, model: hosted ? `${hosted.name} (${upstream})` : model, runs: rs.length, harness_errors: all.length - rs.length,
      passes, success: r2(passes / Math.max(1, rs.length), 3), false_done: rs.filter((r) => r.false_done).length, timeouts: rs.filter((r) => r.timed_out).length,
      per_scenario: perScenario, median_run_s: r2(med(rs.map((r) => r.run_ms)) / 1000, 1), median_pass_s: r2(med(rs.filter((r) => r.pass).map((r) => r.pass_ms)) / 1000, 1),
      active_min: r2(minutes, 2), outage_s: r2(outage / 1000, 1), calls_per_min: r2(u.requests / minutes, 1), latency_s: r2((sum(rs.map((r) => r.model_ms)) - outage) / Math.max(1, u.requests) / 1000, 2),
      tokens_per_min: { input: Math.round(u.input / minutes), cached: Math.round(u.cached / minutes), output: Math.round(u.output / minutes) },
      tokens_per_run: Math.round((u.input + u.output) / Math.max(1, rs.length)), kib_per_run: Math.round(u.bytes / 1024 / Math.max(1, rs.length)),
      own_key_cny_per_min: r2(own / minutes, 3), own_key_min_per_10_cny: r2(10 / (own / minutes), 1), own_key_cny_per_pass: r2(own / Math.max(1, passes), 3),
      ...(hosted && {
        credits_per_min: r2(credits / minutes, 1), credits_per_run: r2(credits / rs.length, 1), credits_per_pass: r2(credits / Math.max(1, passes), 1),
        hosted_min_per_10_cny: r2(10 / (yuan / minutes), 1), hosted_cny_per_pass: r2(yuan / Math.max(1, passes), 3),
        hosted_min_per_10_cny_full_priced: r2(10 / ((creditsFull * CNY_PER_CREDIT) / minutes), 1),
      }),
    };
  });
}

const out = summarize(rows);
writeFileSync(flag("--out", input.replace(/\.jsonl$/, "-summary.json")), `${JSON.stringify(out, null, 2)}\n`);
for (const s of out) {
  console.log(`${s.label.padEnd(7)} ${s.provider.padEnd(9)} ${String(s.passes).padStart(2)}/${s.runs} fd${s.false_done} to${s.timeouts} ` +
    `${s.median_run_s}s ${s.calls_per_min}c/min in ${s.tokens_per_min.input}/min (${s.tokens_per_min.cached} cached) out ${s.tokens_per_min.output}/min ` +
    `own ¥${s.own_key_cny_per_min}/min ${s.own_key_min_per_10_cny}min/¥10 ¥${s.own_key_cny_per_pass}/pass` +
    (s.credits_per_min != null ? ` | hosted ${s.credits_per_min}cr/min ${s.hosted_min_per_10_cny}min/¥10 ¥${s.hosted_cny_per_pass}/pass (full-priced ${s.hosted_min_per_10_cny_full_priced}min)` : ""));
}
