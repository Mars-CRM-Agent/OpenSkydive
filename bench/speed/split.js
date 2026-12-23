#!/usr/bin/env node
// Where the time of an agent run goes, from the compact event trace bench/cost/once.js keeps on each
// row (bench/speed/events.js). Measured, not estimated: every number comes from service timestamps.
//
//   node bench/speed/split.js <runs.jsonl> [more.jsonl ...] [--label base] [--json out.json]
//
// The run's wall time is cut into parts that add up to it:
//   start    POST /agent to the first planning status (preflight, the first screen read)
//   ttft     model: request sent to the first token, every turn (upload, queue, prefill, retries)
//   gen      model: first token to the end of the stream (decoding the tool calls or the answer)
//   tools    tool time the model stream did not cover (a call runs as soon as it is complete, so
//            most of a turn's tools overlap the rest of its stream), split by the tools' own timing:
//            act (input steps), wait (wait steps), ax (accessibility state read), shot (screenshot and
//            OCR), fit (scaling the picture for the model), other (open_app, lane waits, endTurn)
//   finish   the last turn to the final event (the answer check, a wrap-up, receipts)
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const files = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const label = flag("--label");

export const PARTS = ["start", "ttft", "gen", "act", "wait", "ax", "shot", "fit", "other", "finish"];

// One run: { wall, parts: {start, ttft, ...}, turns, calls, bytes, retries, toolBusy: {...} } or null.
export function splitRun(row) {
  const tr = row.trace;
  const fin = tr?.find((e) => e.k === "final");
  if (!fin) return null;
  const t0 = fin.t - fin.ms;
  const p = Object.fromEntries(PARTS.map((k) => [k, 0]));
  const busy = { act: 0, wait: 0, ax: 0, shot: 0, fit: 0, other: 0 };
  const startEv = tr.find((e) => e.k === "start");
  let edge = startEv ? startEv.t : t0;
  p.start = edge - t0;
  let turns = 0, bytes = 0, retries = 0, tools = [];
  for (const e of tr) {
    if (e.k === "tool") tools.push(e);
    if (e.k === "status" && e.state === "retrying") retries++;
    if (e.k !== "turn") continue;
    turns++;
    bytes += e.bytes ?? 0;
    const win = e.t - edge, model = e.ms ?? 0, ttft = Math.min(e.ttft ?? model, model);
    p.ttft += ttft; p.gen += model - ttft;
    const tail = Math.max(0, win - model);
    // Split the tail by what this turn's tools spent their time on.
    const share = { act: 0, wait: 0, ax: 0, shot: 0, fit: 0, other: 0 };
    for (const x of tools) {
      const tm = x.timing ?? {};
      const wait = tm.wait_ms ?? 0, act = Math.max(0, (tm.steps_ms ?? 0) - wait);
      const known = act + wait + (tm.state_ms ?? 0) + (tm.image_ms ?? 0) + (tm.fit_ms ?? 0);
      const parts = { act, wait, ax: tm.state_ms ?? 0, shot: tm.image_ms ?? 0, fit: tm.fit_ms ?? 0, other: Math.max(0, (x.ms ?? 0) - known) };
      for (const k in parts) { share[k] += parts[k]; busy[k] += parts[k]; }
    }
    const sum = Object.values(share).reduce((a, b) => a + b, 0);
    if (sum > 0) for (const k in share) p[k] += tail * share[k] / sum;
    else p.other += tail;
    tools = [];
    edge = e.t;
  }
  p.finish = Math.max(0, fin.t - edge);
  // The answer check: from the first time an answer was sent back (or judged) to the final event.
  const v0 = tr.find((e) => (e.k === "status" && /verifying/.test(e.msg ?? "")) || e.k === "verdict");
  const pushes = tr.filter((e) => e.k === "status" && /verifying/.test(e.msg ?? "")).length;
  const verdicts = tr.filter((e) => e.k === "verdict").length;
  // First action: the first tool call that changes or opens something (observe is a look, not an action).
  const act0 = tr.find((e) => e.k === "tool0" && e.name !== "observe");
  return { wall: fin.ms, parts: p, turns, calls: row.tool_calls ?? null, bytes, retries, busy, verify: v0 ? fin.t - v0.t : 0, pushes, verdicts, firstAction: act0 ? act0.t - t0 : null };
}

const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// Rows grouped by provider: pass rate, time to pass, and the mean split of every run.
export function summarize(rows) {
  const by = new Map();
  for (const r of rows) {
    if (r.error) continue;
    const s = splitRun(r);
    const g = by.get(r.provider) ?? { provider: r.provider, model: r.model, runs: [], scenarios: new Map() };
    g.runs.push({ row: r, s });
    const sc = g.scenarios.get(r.scenario) ?? [];
    sc.push(r); g.scenarios.set(r.scenario, sc);
    by.set(r.provider, g);
  }
  return [...by.values()].map((g) => {
    const split = g.runs.map((x) => x.s).filter(Boolean);
    const passes = g.runs.filter((x) => x.row.pass);
    const parts = Object.fromEntries(PARTS.map((k) => [k, mean(split.map((s) => s.parts[k]))]));
    const turnModel = split.flatMap((s, i) => g.runs[i]?.row.trace?.filter((e) => e.k === "turn").map((e) => e.ms) ?? []);
    const turnTtft = g.runs.flatMap((x) => x.row.trace?.filter((e) => e.k === "turn").map((e) => e.ttft) ?? []);
    const u = g.runs.map((x) => x.row.usage).filter(Boolean);
    return {
      provider: g.provider, model: g.model, runs: g.runs.length, passes: passes.length,
      median_pass_s: median(passes.map((x) => x.row.pass_ms / 1000)),
      median_run_s: median(g.runs.map((x) => x.row.run_ms / 1000)),
      mean_run_s: mean(split.map((s) => s.wall / 1000)),
      mean_turns: mean(split.map((s) => s.turns)), median_turn_model_ms: median(turnModel), median_turn_ttft_ms: median(turnTtft),
      mean_input_tokens: mean(u.map((x) => x.input)), mean_output_tokens: mean(u.map((x) => x.output)), mean_kib_sent: mean(u.map((x) => x.bytes / 1024)),
      median_first_action_s: median(split.map((s) => (s.firstAction == null ? null : s.firstAction / 1000))),
      retries: split.reduce((a, s) => a + s.retries, 0), mean_verify_s: mean(split.map((s) => s.verify / 1000)), mean_pushes: mean(split.map((s) => s.pushes)), mean_verdicts: mean(split.map((s) => s.verdicts)),
      parts_s: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v == null ? null : v / 1000])),
      scenarios: Object.fromEntries([...g.scenarios].map(([id, rs]) => [id, { runs: rs.length, passes: rs.filter((r) => r.pass).length, median_pass_s: median(rs.filter((r) => r.pass).map((r) => r.pass_ms / 1000)), median_run_s: median(rs.map((r) => r.run_ms / 1000)), mean_turns: mean(rs.map((r) => r.turns ?? 0)) }])),
    };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((r) => !label || r.label === label);
  const sum = summarize(rows);
  const f1 = (x) => (x == null ? "-" : x.toFixed(1));
  console.log(["provider", "pass", "med pass s", "mean run s", "turns", "turn ms", "ttft ms", ...PARTS].join("\t"));
  for (const g of sum) console.log([g.provider, `${g.passes}/${g.runs}`, f1(g.median_pass_s), f1(g.mean_run_s), f1(g.mean_turns), Math.round(g.median_turn_model_ms ?? 0), Math.round(g.median_turn_ttft_ms ?? 0), ...PARTS.map((k) => f1(g.parts_s[k]))].join("\t"));
  const out = flag("--json");
  if (out) writeFileSync(out, JSON.stringify({ label, rows: rows.length, providers: sum }, null, 1));
}
