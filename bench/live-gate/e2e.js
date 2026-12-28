#!/usr/bin/env node
// Live gate end to end (src/agent/live-gate.js) on macOS or Windows: a service of this checkout on --port, its planner
// Mars-Live, hears each recorded take the way the apps send a voice take (HUDModel+Voice.swift, HudModel.Voice.cs):
// the audio streams in real time to /voice/stream (Mars Voice), every partial goes to POST /agent/early, the final
// text to POST /agent/intent (rewrite on), and only a take judged an instruction becomes POST /agent. Per take it
// records the verdict, the judge's time, whether a run (a Mars-Live session) started and how it ended, and the
// credits the server counted for the account before and after (POST /account/refresh: the server's own number).
//   node bench/live-gate/e2e.js --clips <dir of make-clips.js> --account <test account.json> [--port 18941]
//     [--only a,b] [--gap <seconds of quiet before and after>] [--out result.json]
// Only harmless takes: every instruction opens an app, computes or draws on the screen; nothing sends or deletes.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, platform } from "node:os";
import { fileURLToPath } from "node:url";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const clips = arg("clips"), port = Number(arg("port", 18941)), only = arg("only")?.split(","), out = arg("out");
const root = fileURLToPath(new URL("../..", import.meta.url));
const base = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body = {}) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const { takes } = JSON.parse(readFileSync(join(clips, "takes.json"), "utf8"));
const win = platform() === "win32";

// This test's own service: a temp config whose planner is Mars-Live, its own log folder, a copy of the account file
// on this machine (the copy is deleted at the end).
const dir = mkdtempSync(join(tmpdir(), "osd-live-gate-"));
copyFileSync(arg("account"), join(dir, "account.json"));
writeFileSync(join(dir, "config.json"), JSON.stringify({ agent: { realtime: true, provider: "openskydive-cloud-live" } }));
const env = { ...process.env, OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_CONFIG: join(dir, "config.json"), OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json") };
if (win) env.OPENSKYDIVE_NATIVE_SOCKET = `\\\\.\\pipe\\openskydive-native-gate-${port}`;
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { cwd: root, env, stdio: "ignore", detached: !win });
const stopService = () => { try { win ? execFileSync("taskkill", ["/F", "/T", "/PID", String(svc.pid)], { stdio: "ignore" }) : process.kill(-svc.pid, "SIGTERM"); } catch { /* gone */ } };
process.on("exit", () => { stopService(); if (out) try { copyFileSync(join(dir, "openskydive.log"), out.replace(/\.json$/, "") + ".log"); } catch { /* no log */ } rmSync(dir, { recursive: true, force: true }); }); // the service log stays next to --out
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ } await sleep(250); }
const acct = await fetch(`${base}/account`).then((r) => r.json());
if (!acct.signed_in || !acct.live) { console.error("the test account is not signed in or has no Mars-Live"); process.exit(3); }

const used = async () => Number((await post("/account/refresh")).credits?.used ?? (await fetch(`${base}/account`).then((r) => r.json())).credits?.used);
const logLines = () => { try { return readFileSync(join(dir, "openskydive.log"), "utf8").split("\n"); } catch { return []; } };

// Apps a take may open, closed again only when they were not running before it.
const APPS = win ? ["CalculatorApp", "notepad", "mspaint"] : ["Calculator", "Notes", "Calendar"];
const running = (a) => { try { return win ? execFileSync("powershell.exe", ["-NoProfile", "-Command", `@(Get-Process ${a} -ErrorAction SilentlyContinue).Count`]).toString().trim() !== "0" : execFileSync("pgrep", ["-x", a]).length > 0; } catch { return false; } };
const close = (a) => { try { win ? execFileSync("taskkill", ["/F", "/IM", `${a}.exe`], { stdio: "ignore" }) : execFileSync("osascript", ["-e", `tell application "${a}" to quit`], { stdio: "ignore" }); } catch { /* gone */ } };

// One take: PCM16 WAV -> 100 ms Float32 frames in real time to /voice/stream?model=mars; resolves the final text.
async function hear(take) {
  const wav = readFileSync(join(clips, take.file)), at = wav.indexOf("data", 12); // `say` writes an FLLR chunk first
  const pcm = wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
  const ws = new WebSocket(`ws://127.0.0.1:${port}/voice/stream?model=mars&locale=${take.lang === "en" ? "en-US" : "zh-CN"}`);
  ws.binaryType = "arraybuffer";
  const finals = [], t0 = Date.now();
  let partial = "";
  hear.partials = []; hear.t0 = t0;
  const joined = () => [...finals, partial].filter(Boolean).join(take.lang === "en" ? " " : "");
  const done = new Promise((ok) => {
    ws.onmessage = (m) => {
      const r = JSON.parse(m.data);
      if (r.error) { ok(""); return; }
      if (r.is_final) { if (r.text) finals.push(r.text); partial = ""; } else partial = r.text ?? "";
      if (r.text) hear.partials.push([Date.now() - t0, r.is_final ? "F" : "p", joined()]);
      if (r.text) post("/agent/early", { take: take.name, text: joined() }).catch(() => {});
      if (r.is_eof) ok(finals.join(take.lang === "en" ? " " : ""));
    };
    ws.onclose = () => ok(finals.join(take.lang === "en" ? " " : ""));
  });
  await new Promise((ok) => { ws.onopen = ok; });
  const frame = 3200; // 100 ms of 16 kHz PCM16
  for (let i = 0; i < pcm.length; i += frame) {
    const s = pcm.subarray(i, i + frame), f = new Float32Array(s.length >> 1);
    for (let k = 0; k < f.length; k++) f[k] = s.readInt16LE(k * 2) / 32768;
    ws.send(f.buffer);
    await sleep(100);
  }
  for (let i = 0; i < 25; i++) { ws.send(new Float32Array(1600).buffer); await sleep(100); } // the quiet after speech
  ws.send("Done");
  return Promise.race([done, sleep(20000).then(() => finals.join(" "))]);
}

async function runOf(id, limitMs = 150000) {
  const t0 = Date.now();
  for (;;) {
    const r = (await fetch(`${base}/agent/runs`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((x) => x.json())).runs.find((x) => x.run_id === id);
    if (r?.result || Date.now() - t0 > limitMs) return r?.result ?? { state: "timeout" };
    await sleep(1000);
  }
}

const rows = [];
const utc = () => new Date().toISOString().slice(0, 19) + "Z";
const gap = Number(arg("gap", 0)) * 1000; // quiet before the first take and after the last (the server ledger is read by time)
const window = { started_at: utc() };
await sleep(gap);
window.first_take_at = utc();
for (const take of takes.filter((t) => !only || only.includes(t.name))) {
  const before = Object.fromEntries(APPS.map((a) => [a, running(a)]));
  const logFrom = logLines().length;
  const c0 = await used();
  const heard = await hear(take);
  const t1 = Date.now(), intentAt = t1 - hear.t0;
  const v = heard ? await post("/agent/intent", { text: heard, rewrite: true, vocabulary: [] }) : { instruction: false, by: "nothing heard" };
  const judgeMs = Date.now() - t1;
  let run = null;
  if (v.instruction) {
    const r = await post("/agent", { instruction: v.text ?? heard });
    run = { id: r.run_id, ...(await runOf(r.run_id)) };
  }
  await sleep(6000); // the server counts the last generation's tokens
  const c1 = await used();
  const lines = logLines().slice(logFrom);
  const log = lines.filter((l) => /agent intent|live gate/.test(l)); // timestamped
  const liveOpened = lines.filter((l) => /agent live: session opened/.test(l)).length;
  const row = { at: utc(), name: take.name, want: take.want, lang: take.lang, heard, instruction: v.instruction, by: v.by, judge_ms: judgeMs,
    run_started: !!run, live_opened: liveOpened, run_state: run?.state ?? null, run_answer: String(run?.text ?? "").slice(0, 120), credits: Math.round((c1 - c0) * 1000) / 1000, log, partials: hear.partials, intent_at_ms: intentAt };
  rows.push(row);
  console.log(JSON.stringify(row));
  for (const a of APPS) if (!before[a] && running(a)) close(a);
  await sleep(1500);
}
window.last_take_done_at = utc();
await sleep(gap);
window.ended_at = utc();
const sum = (f) => rows.filter(f).length;
const summary = { platform: platform(), takes: rows.length, ...window, live_opened: rows.reduce((n, r) => n + r.live_opened, 0), valid: sum((r) => r.want), valid_ran: sum((r) => r.want && r.run_started), invalid: sum((r) => !r.want), invalid_runs: sum((r) => !r.want && r.run_started), invalid_live_opened: rows.filter((r) => !r.want).reduce((n, r) => n + r.live_opened, 0),
  invalid_credits: Math.round(rows.filter((r) => !r.want).reduce((n, r) => n + r.credits, 0) * 1000) / 1000 };
console.log(JSON.stringify(summary));
if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 1));
process.exit(0);
