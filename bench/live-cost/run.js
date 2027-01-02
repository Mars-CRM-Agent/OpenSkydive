#!/usr/bin/env node
// Where a Mars-Live task's credits go: fixed read-only tasks typed into a test service whose planner is Mars-Live,
// each generation's token use by modality (the `agent live: generation` log line, realtime.js liveUsage), each turn's
// tool calls (/events) and the answer. Live bills every generation for the whole context, so the input per
// generation and the number of generations per task are what this measures.
//   node bench/live-cost/run.js --account <account.json on this machine> [--reps 1] [--only 0,2] [--port 18951]
//     [--out file.json] [--trace 1] [--fresh] [--reset]
// A live test: run it inside the host queue (openskydive queue --app <bundle ids> -- node bench/live-cost/run.js ...).
import "../../src/test-mac-only.js";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, platform } from "node:os";
import { fileURLToPath } from "node:url";
import { TASKS } from "./tasks.js";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const fresh = process.argv.includes("--fresh"), reset = process.argv.includes("--reset");
const port = Number(arg("port", 18951)), reps = Number(arg("reps", 1)), only = arg("only")?.split(",").map(Number), out = arg("out");
const win = platform() === "win32";
const root = fileURLToPath(new URL("../..", import.meta.url));
const base = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, body = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

const dir = mkdtempSync(join(tmpdir(), "osd-live-cost-"));
copyFileSync(arg("account"), join(dir, "account.json"));
writeFileSync(join(dir, "config.json"), JSON.stringify({ agent: { realtime: true, provider: "openskydive-cloud-live" } }));
const env = { ...process.env, OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_CONFIG: join(dir, "config.json"), OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"), OPENSKYDIVE_LIVE_TRACE: arg("trace") ? "1" : "" };
if (win) env.OPENSKYDIVE_NATIVE_SOCKET = `\\\\.\\pipe\\openskydive-native-cost-${port}`;
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { cwd: root, env, stdio: "ignore", detached: !win });
const stop = () => { try { win ? execFileSync("taskkill", ["/F", "/T", "/PID", String(svc.pid)], { stdio: "ignore" }) : process.kill(-svc.pid, "SIGTERM"); } catch { /* gone */ } };
process.on("exit", () => { stop(); if (out) try { copyFileSync(join(dir, "openskydive.log"), out.replace(/\.json$/, "") + ".log"); } catch { /* none */ } rmSync(dir, { recursive: true, force: true }); });
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ } await sleep(250); }
const acct = await fetch(`${base}/account`).then((r) => r.json());
if (!acct.signed_in || !acct.live) { console.error("the test account is not signed in or has no Mars-Live"); process.exit(3); }
const logLines = () => { try { return readFileSync(join(dir, "openskydive.log"), "utf8").split("\n"); } catch { return []; } };

// Mars-Live's rates, US$ per million tokens (Mars_CRM live_relay/meter.rs LIVE_RATES); credits = US$ x 300.
const RATE_IN = { TEXT: 0.75, AUDIO: 3.0, IMAGE: 1.0, VIDEO: 1.0 }, RATE_OUT = { TEXT: 4.5, AUDIO: 12.0 };
// As the server prices it (meter.rs usage_of): tokens no modality lists go at the dearest rate of their side (audio),
// thinking at the text output rate, the tool-use prompt at the text input rate.
function generation(line) {
  const m = line.match(/generation (\d+) in (\d+)(?: \(([^)]*)\))? out (\d+)(?: \(([^)]*)\))?(?: cached \d+)?(?: thoughts (\d+))?(?: tool (\d+))?/);
  if (!m) return null;
  const split = (s) => Object.fromEntries((s ?? "").split(", ").filter(Boolean).map((p) => { const [k, v] = p.split(" "); return [k, Number(v)]; }));
  const inn = split(m[3]), outp = split(m[5]);
  const rest = (total, by) => Math.max(0, total - Object.values(by).reduce((a, b) => a + b, 0));
  if (rest(Number(m[2]), inn)) inn.UNLISTED = rest(Number(m[2]), inn);
  if (rest(Number(m[4]), outp)) outp.UNLISTED = rest(Number(m[4]), outp);
  const usd = (Object.entries(inn).reduce((n, [k, v]) => n + v * (RATE_IN[k] ?? RATE_IN.AUDIO), 0) + Object.entries(outp).reduce((n, [k, v]) => n + v * (RATE_OUT[k] ?? RATE_OUT.AUDIO), 0)
    + Number(m[6] ?? 0) * RATE_OUT.TEXT + Number(m[7] ?? 0) * RATE_IN.TEXT) / 1e6;
  return { n: Number(m[1]), in: Number(m[2]), inBy: inn, out: Number(m[4]), outBy: outp, credits: Math.round(usd * 300 * 1000) / 1000 };
}

const APPS = win ? ["CalculatorApp", "notepad", "mspaint"] : ["Calculator", "Notes", "Calendar"];
const close = (a) => { try { win ? execFileSync("taskkill", ["/F", "/IM", `${a}.exe`], { stdio: "ignore" }) : execFileSync("osascript", ["-e", `tell application "${a}" to quit`], { stdio: "ignore" }); } catch { /* not running */ } };

async function runTask(task) {
  // --fresh: each task starts from closed apps. Off by default: on the Mac a Calculator reopened after quit often had
  // no window for observe ("no window for Calculator", 2026-12-25), a failure of the setup and not of the planner.
  if (fresh) { for (const a of APPS) close(a); await sleep(1500); }
  // --reset: every task starts from the same desktop, so arms run one after another are comparable: the apps quit,
  // then Calculator started as OpenSkydive starts apps (macOS: in the background, so with Stage Manager on its window
  // waits in the strip; Windows: in front) and the other two not running.
  if (reset) {
    for (const a of APPS) close(a);
    await sleep(1500);
    try { execFileSync(win ? "cmd" : "open", win ? ["/c", "start", "", "calc"] : ["-g", "-a", "Calculator"]); } catch { /* reported by the task */ }
    await sleep(2000);
  }
  const from = logLines().length, t0 = Date.now();
  const r = await post("/agent", { instruction: task.text });
  if (!r.run_id) { console.error(`/agent refused ${task.id}: ${JSON.stringify(r).slice(0, 300)}`); process.exit(4); }
  const turns = [], tools = [];
  const sse = await fetch(`${base}/events?run_id=${r.run_id}`);
  const reader = sse.body.getReader(), dec = new TextDecoder();
  let buf = "", final = null;
  const deadline = Date.now() + 180000;
  while (!final && Date.now() < deadline) {
    const { value, done } = await Promise.race([reader.read(), sleep(5000).then(() => ({ value: null, done: false }))]);
    if (done) break;
    if (value) buf += dec.decode(value, { stream: true });
    for (let i; (i = buf.indexOf("\n\n")) >= 0;) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("");
      if (!data) continue;
      let e; try { e = JSON.parse(data); } catch { continue; }
      if (e.type === "turn") turns.push({ n: e.n, ms: e.ms, tools: e.tool_calls });
      if (e.type === "tool") tools.push(e.state === "started" ? { name: e.name, args: e.args } : { name: e.name, state: e.state, note: e.note });
      if (e.type === "final") final = e;
    }
  }
  reader.cancel().catch(() => {});
  await sleep(3000); // the last usageMetadata comes after turnComplete
  const gens = logLines().slice(from).map(generation).filter(Boolean);
  if (fresh) for (const a of APPS) close(a);
  return { task: task.id, text: task.text, ok: final?.ok ?? null, answer: String(final?.text ?? "").slice(0, 160), ms: Date.now() - t0, turns, tools, generations: gens,
    credits: Math.round(gens.reduce((n, g) => n + g.credits, 0) * 1000) / 1000, in_tokens: gens.reduce((n, g) => n + g.in, 0), usage: final?.usage ?? null, video_frames: final?.video_frames ?? null };
}

const rows = [];
const started = new Date().toISOString().slice(0, 19) + "Z";
for (let rep = 0; rep < reps; rep++) {
  for (const [i, task] of TASKS.entries()) {
    if (only && !only.includes(i)) continue;
    const row = { rep, at: new Date().toISOString().slice(0, 19) + "Z", ...(await runTask(task)) };
    row.pass = task.check(row);
    rows.push(row);
    console.log(JSON.stringify({ ...row, generations: row.generations.map((g) => `${g.n}: in ${g.in} ${JSON.stringify(g.inBy)} out ${g.out} ${JSON.stringify(g.outBy)} = ${g.credits}`) }));
  }
}
const sum = (f) => Math.round(rows.reduce((n, r) => n + f(r), 0) * 1000) / 1000;
const summary = { platform: platform(), started_at: started, ended_at: new Date().toISOString().slice(0, 19) + "Z", tasks: rows.length, ok: rows.filter((r) => r.ok).length, pass: rows.filter((r) => r.pass).length,
  generations: sum((r) => r.generations.length), credits_est: sum((r) => r.credits), median_ms: rows.map((r) => r.ms).sort((a, b) => a - b)[rows.length >> 1] ?? null };
console.log(JSON.stringify(summary));
if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 1));
process.exit(0);
