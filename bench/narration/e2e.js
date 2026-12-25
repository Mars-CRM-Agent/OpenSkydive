#!/usr/bin/env node
// Narration with instructions in between, end to end on macOS or Windows (founder 2026-12-25). A service of --root (this
// checkout by default; a main checkout for "before") on --port hears the recorded script (make-clips.js) the way the
// apps send voice takes (HUDModel+Voice.swift, HudModel.Voice.cs): each take streams in real time to /voice/stream
// (Mars Voice), partials go to POST /agent/early, the final text to POST /agent/intent (rewrite on), and a take judged
// an instruction steers the run in progress, else continues the last run (the apps' .steer / .continueLast), else
// starts one. The presenter does not wait for a run: the next take follows at once, as on the recording.
//   --mode founder: live video is picked in Settings (Mars-Live) while the voice runs go on with the hosted chat
//     model, the state of the founder's recording; --mode normal: the hosted chat model is the planner.
// Per take: the verdict, its time and what it did. Per round: talk that started or steered a run (false trigger), an
// instruction left out (missed), spoken lines of an older run that went on after a newer run started (stale voice,
// from the GET /events voice events), and echo probes: each line the computer said is sent back as a take, as a
// microphone next to the speaker would hear it, and must not count as an instruction (probes never act).
//   node bench/narration/e2e.js --clips <dir> --account <account.json> [--root <checkout>] [--mode founder|normal]
//     [--rounds 5] [--port 18943] [--native-app <OpenSkydiveNative.app>] [--native-socket <path>] [--out r.jsonl] [--dry]
// Only harmless takes: the instructions mark, clear and draw on the screen.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, platform } from "node:os";
import { fileURLToPath } from "node:url";
import { hear } from "./hear.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const clips = arg("clips"), port = Number(arg("port", 18943)), out = arg("out"), mode = arg("mode", "founder"), rounds = Number(arg("rounds", 5));
const dry = process.argv.includes("--dry"); // judge only: no run starts (a check of the bench itself)
const root = arg("root") ?? fileURLToPath(new URL("../..", import.meta.url));
const base = `http://127.0.0.1:${port}`, win = platform() === "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body = {}) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const { takes } = JSON.parse(readFileSync(join(clips, "takes.json"), "utf8"));
const emit = (o) => { const s = JSON.stringify(o); console.log(s); if (out) appendFileSync(out, `${s}\n`); };

// The test's own service: temp config and log folder, a copy of the account file (deleted at the end).
const dir = mkdtempSync(join(tmpdir(), "osd-narration-"));
copyFileSync(arg("account"), join(dir, "account.json"));
const agent = mode === "founder" ? { decider: "local", realtime: true, provider: "openskydive-cloud-live", beforeLive: "" } : { decider: "local", provider: "openskydive-cloud" };
writeFileSync(join(dir, "config.json"), JSON.stringify({ agent }));
const env = { ...process.env, OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_CONFIG: join(dir, "config.json"), OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json") };
if (arg("native-app")) env.OPENSKYDIVE_NATIVE_APP = arg("native-app");
env.OPENSKYDIVE_NATIVE_SOCKET = arg("native-socket") ?? (win ? `\\\\.\\pipe\\openskydive-native-narration-${port}` : join(dir, "native.sock"));
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { cwd: root, env, stdio: "ignore", detached: !win });
const stopService = () => { try { win ? execFileSync("taskkill", ["/F", "/T", "/PID", String(svc.pid)], { stdio: "ignore" }) : process.kill(-svc.pid, "SIGTERM"); } catch { /* gone */ } };
process.on("exit", () => { stopService(); if (out) try { copyFileSync(join(dir, "openskydive.log"), out.replace(/\.jsonl?$/, "") + ".log"); } catch { /* no log */ } rmSync(dir, { recursive: true, force: true }); });
process.on("SIGINT", () => process.exit(130));
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ } await sleep(250); }
const acct = await fetch(`${base}/account`).then((r) => r.json()).catch(() => ({}));
if (!acct.signed_in) { console.error("the test account is not signed in"); process.exit(3); }
const rev = (() => { try { return execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"]).toString().trim(); } catch { return "?"; } })();
emit({ type: "start", mode, root, rev, platform: platform(), at: new Date().toISOString() });

// GET /events: every voice event (audio, text, flush) with its arrival time.
const voice = [];
(async () => {
  const res = await fetch(`${base}/events`);
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = block.split("\n").find((l) => l.startsWith("data: "));
      if (!data) continue;
      try { const ev = JSON.parse(data.slice(6)); if (ev.type === "voice") voice.push({ at: Date.now(), run: ev.run_id, gen: ev.gen, audio: ev.audio ? Buffer.byteLength(ev.audio, "base64") : 0, rate: ev.rate ?? 24000, text: ev.text ?? "", flush: ev.flush ?? null }); } catch { /* not JSON */ }
    }
  }
})().catch(() => {});

const runsNow = async () => (await post("/agent/runs")).runs ?? [];
// The voice lines finished since `from` (a line is a run's generation), for the echo probes.
const linesSince = (from) => {
  const by = new Map();
  for (const v of voice) if (v.at >= from && v.text) by.set(`${v.run}:${v.gen}`, (by.get(`${v.run}:${v.gen}`) ?? "") + v.text);
  return [...by.values()].map((t) => t.trim()).filter((t) => t.length >= 4);
};

for (let round = 1; round <= rounds; round++) {
  const t0 = Date.now(), starts = []; // [{run, at}]: when each run became the one in progress
  let active = null, last = null, probedAt = t0;
  const rows = [], probes = [];
  for (const take of takes) {
    for (const line of linesSince(probedAt)) { // what the computer said since the last take, heard back by a microphone
      const v = await post("/agent/intent", { text: line, rewrite: true, vocabulary: [], spoken: [] });
      probes.push({ line: line.slice(0, 60), instruction: !!v.instruction, by: v.by });
    }
    probedAt = Date.now();
    const heard = await hear(base, port, take, join(clips, take.file), post);
    const t1 = Date.now();
    const v = heard ? await post("/agent/intent", { text: heard, rewrite: true, vocabulary: [] }) : { instruction: false, by: "nothing heard" };
    const ms = Date.now() - t1;
    let did = "nothing";
    if (v.instruction && !dry) {
      const text = v.text ?? heard;
      const running = active && !(await runsNow()).find((r) => r.run_id === active)?.result;
      const r = running ? await post("/agent/steer", { run_id: active, text }) : last ? await post("/agent/steer", { run_id: last, text })
        : await post("/agent", { instruction: text, thread: "new", speak: true, ...(mode === "founder" && { provider: "openskydive-cloud" }) });
      const id = r.run_id ?? r.id ?? null;
      did = running ? "steered" : "started";
      if (id && id !== active) starts.push({ run: id, at: Date.now() });
      active = last = id ?? last;
    }
    const row = { type: "take", round, name: take.name, kind: take.kind, heard, instruction: !!v.instruction, by: v.by, judge_ms: ms, did, run: active };
    rows.push(row); emit(row);
    await sleep(800);
  }
  // Let the last runs finish and their lines play out.
  for (let i = 0; i < 150; i++) { const rs = await runsNow(); if (!rs.some((r) => !r.result)) break; await sleep(1000); }
  await sleep(12000);
  const all = await runsNow();
  // Stale voice: audio of a run that arrived over 300 ms after a newer run started.
  const order = new Map(starts.map((s, i) => [s.run, i]));
  const stale = voice.filter((v) => v.at >= t0 && v.audio && order.has(v.run) && starts.some((s, j) => j > order.get(v.run) && s.at < v.at - 300));
  const staleLines = new Set(stale.map((v) => `${v.run}:${v.gen}`));
  const summary = {
    type: "round", round, mode, rev, seconds: Math.round((Date.now() - t0) / 1000),
    false_trigger: rows.filter((r) => r.kind === "say" && r.instruction).length, missed: rows.filter((r) => r.kind === "do" && !r.instruction).length,
    talk_steered_a_run: rows.filter((r) => r.kind === "say" && r.did === "steered").length,
    stale_lines: staleLines.size, stale_seconds: Math.round(stale.reduce((s, v) => s + v.audio / 2 / v.rate, 0) * 10) / 10,
    echo_probes: probes.length, echo_as_instruction: probes.filter((p) => p.instruction).length,
    judge_ms: rows.map((r) => [r.name, r.judge_ms, r.by]),
    runs: starts.map((s) => ({ run: s.run.slice(0, 8), state: all.find((r) => r.run_id === s.run)?.result?.state ?? "?" })),
    probes,
  };
  emit(summary);
  await sleep(3000);
}
process.exit(0);
