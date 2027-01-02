#!/usr/bin/env node
// One take of the scheduling bench (README.md) against a running service started with agent.concurrent on: posts the
// instruction, sends the scenario's words at their moments, follows every run the service starts in the take (its own
// service, so every run is the take's), waits for all of them to end and scores each task against the readback.
//   node bench/sched/run.js <port> <scenario id> <out.jsonl> [label]
// A result line: {scenario, label, runs: [{run_id, instruction, ok, task, truth, false_fail, false_done, ms}], mixed
// (a run reporting another task's work), in_order (same app: the later task acted only after the first ended),
// stopped, ms, wall time}. All words, documents and apps are made up (scenarios.js).
import "../../src/test-mac-only.js";
import { SCENARIOS, closeAll } from "./scenarios.js";
import { host } from "../steer-done/host.js";
import { app2 } from "./apps.js";
import { appendFileSync } from "node:fs";
import { takeDir, dropDir } from "../steer-done/takedir.js";

const [port, id, out, label = ""] = process.argv.slice(2);
const sc = SCENARIOS.find((s) => s.id === id);
if (!sc) { console.error(`unknown scenario ${id}`); process.exit(2); }
const base = `http://127.0.0.1:${port}`;
const post = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const WAIT_MS = Number(process.env.SD_WAIT_MS ?? 300000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = takeDir("sched-");
// A file the task says does not exist must not be there: an earlier run (the other side of this take) may have made it.
closeAll();
if (sc.missing) host.sweep(sc.missing);
sc.setup(dir);
await sleep(1500);

const runs = new Map(); // run id -> {instruction, events, final, t0}
let first = null;
const counts = { tool: 0 }, fired = new Set(), ctl = new AbortController(), t0 = Date.now();
const runOf = (rid) => { if (!runs.has(rid)) runs.set(rid, { instruction: null, events: [], final: null, at: Date.now() - t0 }); return runs.get(rid); };

async function fire(t, i) {
  if (fired.has(i)) return;
  fired.add(i);
  if (t.delay) await sleep(t.delay);
  const r = await post("/agent/steer", { run_id: first, text: t.text });
  runOf(first).events.push({ type: "bench_steer", text: t.text, answered_by: r.run_id, at: Date.now() - t0 });
  if (r.run_id && r.run_id !== first) runOf(r.run_id).instruction ??= t.text;
}

function onEvent(e) {
  if (!e.run_id) return;
  const r = runOf(e.run_id);
  r.events.push({ ...e, at: Date.now() - t0 });
  if (e.type === "task") r.instruction = e.instruction;
  if (e.type === "final") r.final = { ...e, at: Date.now() - t0 };
  if (e.run_id === first && e.type === "tool" && e.state === "done") {
    counts.tool++;
    (sc.triggers ?? []).forEach((t, i) => { if (counts.tool === (t.n ?? 1)) fire(t, i); });
  }
}

const sse = fetch(`${base}/events`, { signal: ctl.signal, headers: { accept: "text/event-stream" } }).then(async (res) => {
  const dec = new TextDecoder();
  let buf = "", skip = true;
  setTimeout(() => { skip = false; }, 300);
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let k;
    while ((k = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
      if (line.startsWith("data:") && !skip) try { onEvent(JSON.parse(line.slice(5))); } catch {}
    }
  }
}).catch(() => {});
void sse;

await sleep(500);
const frontStart = host.front();
// SD_VOICE=1: the words count as spoken in the bar, so the run works in front (src/agent/stage.js).
const said = process.env.SD_VOICE === "1" ? { context: { input: "voice" } } : {};
first = (await post("/agent", { instruction: sc.instruction, thread: "new", ...said })).run_id;
runOf(first).instruction ??= sc.instruction;
const allDone = () => runs.size > 0 && [...runs.values()].every((r) => r.final);
while (!allDone() && Date.now() - t0 < WAIT_MS) await sleep(250);
if (sc.then && allDone()) { // the sequential baseline: the second task as a new run after the first ended
  const id2 = (await post("/agent", { instruction: sc.then, thread: "new" })).run_id;
  runOf(id2).instruction ??= sc.then;
  while (!allDone() && Date.now() - t0 < WAIT_MS) await sleep(250);
}
await sleep(1500);
ctl.abort();

// Each run to its tasks: the ones whose document or file its own words name, and those of words it took in order (its
// "instruction" events after the first); a run that carried two tasks is right only when both are done.
const list = [...runs.entries()].filter(([, r]) => r.instruction).map(([rid, r]) => {
  const said = [r.instruction, ...r.events.filter((e) => e.type === "instruction" && e.n > 1).map((e) => e.text ?? "")];
  const mine = sc.tasks.filter((t) => said.some((w) => w.includes(t.key)));
  const task = mine[0] ?? null;
  const truth = mine.length ? mine.every((t) => !!t.done()) : null, ok = !!r.final?.ok;
  const others = sc.tasks.filter((t) => !mine.includes(t)).map((t) => t.key);
  return { run_id: rid, instruction: r.instruction.slice(0, 80), task: mine.map((t) => t.key).join("+") || null, ok, truth, stopped: r.events.some((e) => e.type === "status" && e.state === "stopped"),
    false_fail: truth === true && !ok, false_done: truth === false && ok, mixed: others.some((k) => String(r.final?.text ?? "").includes(k)),
    first_act: r.events.find((e) => e.type === "tool" && e.name !== "observe")?.at ?? null, end: r.final?.at ?? null, ms: r.final?.ms ?? null, final: String(r.final?.text ?? "").slice(0, 160) };
});
const a = list.find((r) => r.run_id === first), later = list.filter((r) => r.run_id !== first);
const line = {
  scenario: id, label, runs: list, run_count: list.length, expect_runs: sc.expectRuns ?? null, timed_out: !allDone(),
  in_order: sc.inOrder ? later.every((r) => r.first_act == null || (a?.end != null && r.first_act >= a.end)) : undefined,
  stopped_all: sc.stopAll ? list.every((r) => r.stopped) : undefined,
  made_missing: sc.missing ? host.saved(sc.missing).length > 0 : undefined,
  // Each document as the run left it: the one in front must change only as its own task says (PR #325).
  texts: Object.fromEntries(["steer-sa", "steer-sb"].map((k) => [k, host.text(k)])),
  // Documents of a task's name open from another folder: a run that opened one makes the take no clean measurement.
  strays: Object.fromEntries(sc.tasks.map((t) => [t.key, (t.key.startsWith("sched-") ? app2 : host).strays?.(t.key) ?? null])),
  tasks_right: sc.tasks.filter((t) => t.done()).length, ms: Date.now() - t0, front: [frontStart, host.front()], at: new Date().toISOString(),
};
appendFileSync(out, `${JSON.stringify(line)}\n`);
appendFileSync(out.replace(/\.jsonl$/, "") + `-${id}-events.jsonl`, `${JSON.stringify({ label, runs: Object.fromEntries(runs) })}\n`);
console.log(`${id} ${label}: runs=${list.length} ${list.map((r) => `${r.task}:${r.ok ? "ok" : "no"}/${r.truth}`).join(" ")} ${Math.round(line.ms / 1000)} s`);
closeAll(); // the editor lets go of a file it has open only when it closes
if (sc.missing) host.sweep(sc.missing);
dropDir(dir);
