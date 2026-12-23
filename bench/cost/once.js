#!/usr/bin/env node
// One cost-benchmark run: one scenario, one planner provider, on an OpenSkydive service.
//
//   node bench/cost/once.js <scenario> <provider> [--label before] [--rep 1] [--timeout 180] [--out <file.jsonl>] [--prefetch on|off]
//
// It holds the host-wide live queue for the scenario's apps (it re-runs itself under
// `openskydive queue --app ...`), then: setup -> the readback must fail -> POST /agent with the
// provider on a new thread -> the readback every 500 ms -> the run ends (or the timeout stops it)
// -> one more readback -> reset -> one JSON row appended to the out file.
// Pass is the scenario's own readback, never the model's answer. The run is not stopped when the
// readback passes: the user pays for every call until the planner ends the run, so the row's
// tokens cover the whole run. pass_ms is when the readback first passed; run_ms is the run's wall time.
// --prefetch sets agent.prefetchFrames in the service's config file (OPENSKYDIVE_CONFIG, the same file the
// service reads; it re-reads it for every run) before the run, so one service serves both sides of an A/B.
// The service is OPENSKYDIVE_URL (default http://127.0.0.1:18795, a spare one: never 18790 for a bench).
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadScenario } from "../compare-video/lib/scenarios.js";
import { runEvents, compactTrace } from "../speed/events.js";

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const [scenarioId, provider] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const BASE = process.env.OPENSKYDIVE_URL || "http://127.0.0.1:18795";
const timeoutS = Number(flag("--timeout", 180));
const out = flag("--out", fileURLToPath(new URL("./results/runs.jsonl", import.meta.url)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prefetch = flag("--prefetch", null);

// CPU seconds used so far by the native helper(s) and this service (macOS ps TIME), to charge a run its
// capture work; null where ps cannot tell.
function cpuSeconds() {
  if (process.platform !== "darwin") return null;
  const port = new URL(BASE).port;
  const r = spawnSync("ps", ["-A", "-o", "time=,command="], { encoding: "utf8" });
  if (r.status !== 0) return null;
  let s = 0;
  for (const line of r.stdout.split("\n")) {
    const m = /^\s*(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s+(.*)$/.exec(line);
    if (!m || !(/OSDNative/.test(m[4]) || (port && m[4].includes(`serve --port ${port}`)))) continue;
    s += Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return s;
}

// One side of the frame-prefetch A/B (src/agent/prefetch.js): written before the run starts.
function setPrefetch(on) {
  const file = process.env.OPENSKYDIVE_CONFIG;
  if (!file) throw new Error("--prefetch needs OPENSKYDIVE_CONFIG, the config file the service reads");
  const cfg = JSON.parse(readFileSync(file, "utf8"));
  cfg.agent = { ...(cfg.agent ?? {}), prefetchFrames: on };
  writeFileSync(file, JSON.stringify(cfg, null, 2));
}

async function api(path, body) {
  const res = await fetch(BASE + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`OpenSkydive ${path}: ${res.status} ${j.error ?? ""}`);
  return j;
}

const check = async (s) => { try { return await s.readback(); } catch (e) { return { pass: false, detail: `readback error: ${e.message}` }; } };
const runOf = async (id) => (await api("/agent/runs", {})).runs.find((x) => x.run_id === id);

async function main() {
  if (!scenarioId || !provider) { console.error("usage: once.js <scenario> <provider> [--label l] [--rep n] [--timeout s] [--out file]"); return 2; }
  const scenario = await loadScenario(scenarioId);
  if (!process.env.OPENSKYDIVE_QUEUE_HELD) return requeue(scenario);
  const d = await api("/agent/decider");
  const p = d.providers?.find((x) => x.name === provider);
  if (!p) throw new Error(`provider ${provider} is not configured on ${BASE}`);
  const row = { label: flag("--label", "run"), rep: Number(flag("--rep", 1)), scenario: scenario.id, provider, model: p.model,
    version: (await api("/health")).version, instruction: scenario.instruction, started_at: new Date().toISOString(), timeout_s: timeoutS, ...(prefetch && { prefetch: prefetch === "on" }) };
  if (prefetch) setPrefetch(prefetch === "on");
  try {
    await scenario.setup().catch(async (e) => { await scenario.reset(); await scenario.setup(); row.setup_retry = e.message; });
    const before = await check(scenario);
    if (before.pass) throw new Error(`setup left the readback passing (${before.detail})`);
    const cpu0 = cpuSeconds(), t0 = Date.now();
    const { run_id } = await api("/agent", { instruction: scenario.instruction, thread: "new", provider });
    let passAt = null, detail = "", run = null;
    while (Date.now() - t0 < timeoutS * 1000) {
      run = await runOf(run_id);
      if (!passAt) { const r = await check(scenario); detail = r.detail; if (r.pass) passAt = Date.now(); }
      if (run?.result) break;
      await sleep(500);
    }
    if (!run?.result) { row.timed_out = true; await api("/agent/stop", { run_id }).catch(() => null); await sleep(1500); run = await runOf(run_id); }
    // A UI can take a moment to settle after the last action (a saved file, an export).
    for (let i = 0; !passAt && i < 6; i++) { const r = await check(scenario); detail = r.detail; if (r.pass) passAt = Date.now(); else await sleep(500); }
    const res = run?.result ?? {}, cpu1 = cpuSeconds();
    if (cpu0 != null && cpu1 != null) row.cpu_s = +(cpu1 - cpu0).toFixed(2); // helper + service, readbacks included
    Object.assign(row, {
      pass: !!passAt, pass_ms: passAt ? passAt - t0 : null, run_ms: res.ms ?? Date.now() - t0, detail,
      said_done: res.ok === true, false_done: res.ok === true && !passAt, state: res.state ?? null, code: res.code ?? null,
      answer: String(res.text ?? "").slice(0, 300), turns: res.turns ?? null, tool_calls: res.tool_calls ?? null, model_ms: res.model_ms ?? null,
      usage: res.usage ?? null, run_id, ...(res.prefetch && { prefetch_stats: res.prefetch }),
    });
    row.trace = compactTrace(await runEvents(BASE, run_id)); // the time split (bench/speed/split.js)
  } catch (e) {
    row.error = e.message; // a harness fault: the row says nothing about the planner
  } finally {
    try { await scenario.reset(); } catch (e) { row.reset_error = e.message; }
  }
  mkdirSync(dirname(out), { recursive: true });
  appendFileSync(out, `${JSON.stringify(row)}\n`);
  const u = row.usage;
  console.log(`${row.pass ? "PASS" : row.error ? "ERROR" : "FAIL"} ${row.scenario} ${provider}${prefetch ? `@${prefetch}` : ""} rep ${row.rep}: ${row.run_ms ?? "-"} ms, ${row.turns ?? "-"} turns` +
    `${u ? `, ${u.input} in (${u.cached} cached) ${u.output} out, ${Math.round(u.bytes / 1024)} KiB sent` : ""}${row.error ? ` (${row.error})` : ` (${row.detail})`}`);
  return 0;
}

function requeue(scenario) {
  const self = fileURLToPath(import.meta.url);
  const cli = fileURLToPath(new URL("../../bin/openskydive.js", import.meta.url));
  const q = [cli, "queue", ...scenario.apps.flatMap((a) => ["--app", a]), "--", process.execPath, self, ...args];
  return new Promise((ok) => {
    const child = spawn(process.execPath, q, { stdio: "inherit", env: { ...process.env, OPENSKYDIVE_URL: BASE } });
    child.on("exit", (code) => ok(code ?? 1));
  });
}

main().then((code) => process.exit(code), (e) => { console.error(e.stack || e.message); process.exit(1); });
