#!/usr/bin/env node
// One take of the steer bench (README.md) against a running service: posts the instruction, sends the scenario's new
// words at their moments, waits for the run's end and scores it against the readback.
//   node bench/steer-done/run.js <port> <scenario id> <out.jsonl> [label]
// A result line: {scenario, label, ok (the run's own verdict), truth (the readback), false_fail, false_done, error_steered,
// ms, turns, steers, final}. Words, documents and apps are made up (scenarios.js).
import "../../src/test-mac-only.js";
import { appendFileSync } from "node:fs";
import { takeDir, dropDir } from "./takedir.js";
import { DOCS, SCENARIOS, closeDocs } from "./scenarios.js";
import { host } from "./host.js";

const [port, id, out, label = ""] = process.argv.slice(2);
const sc = SCENARIOS.find((s) => s.id === id);
if (!sc) { console.error(`unknown scenario ${id}`); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const post = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const WAIT_MS = Number(process.env.SD_WAIT_MS ?? 240000);

const dir = takeDir("steer-done-");
closeDocs();
if (sc.missing) host.sweep(sc.missing);
sc.setup(dir);
await new Promise((r) => setTimeout(r, 1500));

const events = [];
let runId = null, final = null, steers = 0;
const counts = { tool: 0, mark: 0, answer: 0 };
const fired = new Set();
const ctl = new AbortController();
const t0 = Date.now();

async function fire(trigger, i) {
  if (fired.has(i)) return;
  fired.add(i);
  if (trigger.delay) await new Promise((r) => setTimeout(r, trigger.delay));
  if (final) return;
  if (trigger.stop) { events.push({ type: "bench_stop", at: Date.now() - t0 }); await post("/agent/stop", { run_id: runId }); return; }
  steers++;
  events.push({ type: "bench_steer", n: steers + 1, text: trigger.text, at: Date.now() - t0 });
  const r = await post("/agent/steer", { run_id: runId, text: trigger.text });
  if (r.run_id && r.run_id !== runId) events.push({ type: "bench_newrun", run_id: r.run_id });
}

function onEvent(e) {
  if (!runId || (e.run_id && e.run_id !== runId)) return;
  events.push({ ...e, at: Date.now() - t0 });
  let kind = null;
  if (e.type === "tool" && e.state === "done" && e.name !== "mark_screen") kind = "tool";
  if (e.type === "tool" && e.state === "done" && e.name === "mark_screen") kind = "mark";
  if (e.type === "turn" && !e.tool_calls?.length && !e.interrupted && e.ms) kind = "answer"; // a turn without calls: an answer
  if (kind) {
    counts[kind]++;
    if (kind === "mark") counts.tool++;
    sc.triggers.forEach((t, i) => { if (t.after === kind && counts[kind] === (t.n ?? 1)) fire(t, i); else if (t.after === "tool" && kind === "mark" && counts.tool === (t.n ?? 1)) fire(t, i); });
  }
  if (e.type === "final") final = e;
}

// Events: SSE from now on (no replay of earlier runs).
const sse = fetch(`${base}/events`, { signal: ctl.signal, headers: { accept: "text/event-stream" } }).then(async (res) => {
  const dec = new TextDecoder();
  let buf = "", skip = true;
  setTimeout(() => { skip = false; }, 300); // the replayed backlog arrives first
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let k;
    while ((k = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
      if (!line.startsWith("data:") || skip) continue;
      try { onEvent(JSON.parse(line.slice(5))); } catch {}
    }
  }
}).catch(() => {});

await new Promise((r) => setTimeout(r, 500));
const frontStart = host.front();
const started = await post("/agent", { instruction: sc.instruction, thread: "new" });
runId = started.run_id;
while (!final && Date.now() - t0 < WAIT_MS) await new Promise((r) => setTimeout(r, 250));
await new Promise((r) => setTimeout(r, 1500)); // the last mark and status events
ctl.abort();
void sse;

const stopped = !!final && (events.some((e) => e.type === "status" && e.state === "stopped"));
const ok = !!final?.ok;
const truth = sc.stopped ? stopped : !!sc.truth(events);
const errorSteered = /steered/i.test(String(final?.text ?? ""));
const paused = /paused/i.test(String(events.findLast((e) => e.type === "status")?.message ?? ""));
const line = {
  scenario: id, label, run_id: runId, ok, truth,
  false_fail: sc.stopped ? !stopped : !ok && truth && !paused, false_done: sc.stopped ? false : ok && !truth, error_steered: errorSteered,
  timed_out: !final, ms: final?.ms ?? Date.now() - t0, turns: final?.turns ?? null, tool_calls: final?.tool_calls ?? null, steers,
  verdicts: events.filter((e) => e.type === "verdict").map((e) => e.done), settled: events.filter((e) => e.type === "settled").length,
  made_missing: sc.missing ? host.saved(sc.missing).length > 0 : undefined,
  paused, agent: events.find((e) => e.type === "step" && e.agent)?.agent ?? null, front: [frontStart, host.front()],
  doc: DOCS[id] ? String(host.text(DOCS[id]) ?? "").slice(0, 300) : undefined,
  // Documents of that name open from another folder: a run that opened one makes the take no clean measurement (takedir.js).
  strays: DOCS[id] ? host.strays?.(DOCS[id]) ?? null : undefined,
  final: String(final?.text ?? "").slice(0, 300), at: new Date().toISOString(),
};
appendFileSync(out, `${JSON.stringify(line)}\n`);
appendFileSync(out.replace(/\.jsonl$/, "") + `-${id}-events.jsonl`, `${JSON.stringify({ label, run_id: runId, events })}\n`);
console.log(`${id} ${label}: ok=${ok} truth=${truth} false_fail=${line.false_fail} false_done=${line.false_done} steered_error=${errorSteered} ${Math.round(line.ms / 1000)} s`);
closeDocs();
if (sc.missing) host.sweep(sc.missing);
dropDir(dir);
process.exit(0);
