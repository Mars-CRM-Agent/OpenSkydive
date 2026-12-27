#!/usr/bin/env node
// Join bench on audio (intent.js HeldTake): a block of join-cases.js takes on one timeline, the gaps between them
// silence, streams in real time to a service of this checkout (planner Mars-Live, so takes meet the live gate) the
// way the macOS app's voice mode hears a microphone: one Mars Voice stream (/voice/stream?model=mars), every partial
// to POST /agent/early, and the recognizer's finals joined into one utterance until the speaker has been quiet for
// the app's default pause (SpeechInput+Pause.swift: VoicePause.standard 2 s, measured from the sound level as
// SoundGate does, the live partial waited for), then the utterance's final POST /agent/early and POST /agent/intent
// (rewrite on). Nothing is executed: no take is ever posted to /agent, so no run and no Mars-Live session opens and
// every take is judged with the agent idle. Per utterance: the takes whose audio it covers, the verdict, the judge's
// time, and the service's intent log line (whether a held take was shown, its age, joined, asked ahead).
//   node bench/live-gate/stream.js --clips <dir of make-join-clips.js> --account <test account.json>
//     --block talk|ins|mixed [--first <n takes>] [--port 18942] [--pause 2] [--out result.json]
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { sequence } from "./join-cases.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const clips = arg("clips"), port = Number(arg("port", 18942)), block = arg("block", "talk"), pause = Number(arg("pause", 2)) * 1000;
const root = fileURLToPath(new URL("../..", import.meta.url)), base = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body = {}) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

const dir = mkdtempSync(join(tmpdir(), "osd-join-"));
copyFileSync(arg("account"), join(dir, "account.json"));
writeFileSync(join(dir, "config.json"), JSON.stringify({ agent: { realtime: true, provider: "openskydive-cloud-live" } }));
const env = { ...process.env, OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_CONFIG: join(dir, "config.json"), OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json") };
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { cwd: root, env, stdio: "ignore", detached: true });
const out = arg("out");
process.on("exit", () => { try { process.kill(-svc.pid, "SIGTERM"); } catch { /* gone */ } if (out) try { copyFileSync(join(dir, "openskydive.log"), out.replace(/\.json$/, "") + ".log"); } catch { /* no log */ } rmSync(dir, { recursive: true, force: true }); });
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ } await sleep(250); }
const acct = await fetch(`${base}/account`).then((r) => r.json());
if (!acct.signed_in || !acct.live) { console.error("the test account is not signed in or has no Mars-Live"); process.exit(3); }
const logLines = () => { try { return readFileSync(join(dir, "openskydive.log"), "utf8").split("\n"); } catch { return []; } };

// The timeline: 3 s of quiet, then each take's PCM and its gap of silence; spans in ms for every take.
const RATE = 16000, takes = sequence(block).slice(0, Number(arg("first", 1e9))), spans = [], chunks = [Buffer.alloc(RATE * 2 * 3)];
let at = 3000;
for (const t of takes) {
  const wav = readFileSync(join(clips, `${t.name}.wav`)), d = wav.indexOf("data", 12);
  const pcm = wav.subarray(d + 8, d + 8 + wav.readUInt32LE(d + 4)), ms = pcm.length / 32;
  spans.push({ ...t, from: at, to: at + ms });
  chunks.push(pcm, Buffer.alloc(Math.round(t.gap * RATE) * 2));
  at += ms + t.gap * 1000;
}
chunks.push(Buffer.alloc(RATE * 2 * 8));
const pcm = Buffer.concat(chunks);

// The app's side: SoundGate on 100 ms frames, finals joined (SpeechInput.join), sent when quiet > pause.
const latin = (c) => /[A-Za-z0-9,.?!;:]/.test(c ?? "");
const joinParts = (parts) => parts.reduce((a, b) => (a && b && latin(a.at(-1)) && latin(b[0]) ? `${a} ${b}` : a + b), "");
let committed = [], partial = "", lastWords = 0, floor = 0.02, lastSound = -1, key = 0, sentUpTo = 0;
const rows = [], deliveries = [];
const t0 = Date.now(), now = () => Date.now() - t0;
const ws = new WebSocket(`ws://127.0.0.1:${port}/voice/stream?model=mars&locale=zh-CN`);
ws.binaryType = "arraybuffer";
ws.onmessage = (m) => {
  const r = JSON.parse(m.data);
  if (r.is_final && r.text) { committed.push(r.text); partial = ""; lastWords = now(); }
  else if (!r.is_final) { if (r.text && r.text !== partial) lastWords = now(); partial = r.text ?? ""; }
  const so = joinParts([...committed, partial]);
  if (so && so.length <= 80) post("/agent/early", { take: `k${key}`, text: so }).catch(() => {});
};
await new Promise((ok) => { ws.onopen = ok; });

let chain = Promise.resolve();
function deliver(text, sentAt) {
  const k = key++, covers = spans.filter((s) => s.from < sentAt && s.to > sentUpTo).map((s) => s.name);
  sentUpTo = sentAt;
  chain = chain.then(async () => {
    await post("/agent/early", { take: `k${k}`, text }).catch(() => {});
    const t1 = Date.now();
    const v = await post("/agent/intent", { text, rewrite: true, vocabulary: [], spoken: [] });
    const row = { sent_ms: sentAt, verdict_ms: Date.now() - t0 - sentAt, heard: text, covers, kinds: [...new Set(covers.map((n) => spans.find((s) => s.name === n).kind))],
      instruction: v.instruction, by: v.by, text: v.text, judge_ms: Date.now() - t1 };
    rows.push(row);
    console.log(JSON.stringify(row));
  });
}

const frame = 3200; // 100 ms
for (let i = 0; i < pcm.length; i += frame) {
  const s = pcm.subarray(i, i + frame), f = new Float32Array(s.length >> 1);
  let sq = 0;
  for (let k = 0; k < f.length; k++) { f[k] = s.readInt16LE(k * 2) / 32768; sq += f[k] * f[k]; }
  const level = Math.sqrt(sq / Math.max(1, f.length)), tl = (i / frame) * 100;
  floor = level < floor ? level : floor + (level - floor) * 0.002;
  if (level > Math.max(0.08, floor * 3)) lastSound = tl;
  ws.send(f.buffer);
  const pending = joinParts([...committed, partial]);
  if (pending) {
    const quietWords = (now() - lastWords) / 1000, heard = lastSound >= 0 ? (tl - lastSound) / 1000 : quietWords;
    const silent = quietWords > pause / 1000 + 6 ? quietWords : heard;
    if (silent > pause / 1000 && (!partial || silent > pause / 1000 + 4)) { const text = pending; committed = []; partial = ""; deliver(text, tl); }
  }
  await sleep(100);
}
ws.send(JSON.stringify({ type: "stop" }));
await chain;
await sleep(2000);
// Each delivery logs one "agent intent" line, in order (intent-check.js); "no verdict ahead" lines go to the take after.
let n = 0;
for (const l of logLines()) {
  if (/no verdict ahead/.test(l) && rows[n]) rows[n].no_ahead = true;
  const m = /agent intent (instruction|ignored) by (.+?) (\d+)ms(.*)$/.exec(l);
  if (!m || !rows[n]) continue;
  Object.assign(rows[n++], { log: l.slice(25), model_ms: Number(/asked ahead (\d+)ms/.exec(m[4])?.[1] ?? m[3]),
    held_ms: Number(/after a held take (\d+)ms/.exec(m[4])?.[1] ?? NaN) || null, joined: /joined with the take before/.test(m[4]), ahead: /asked ahead/.test(m[4]) });
}
const want = (r) => r.kinds.some((k) => k === "instruction" || k.startsWith("split"));
const summary = { block, takes: takes.length, utterances: rows.length, started_at: new Date(t0).toISOString(), ended_at: new Date().toISOString(),
  talk_utterances: rows.filter((r) => !want(r)).length, talk_passed: rows.filter((r) => !want(r) && r.instruction).length,
  verdict_ms_median: [...rows.map((r) => r.verdict_ms)].sort((a, b) => a - b)[Math.floor((rows.length - 1) / 2)] ?? 0, no_ahead: rows.filter((r) => r.no_ahead).length };
console.log(JSON.stringify(summary));
if (out) writeFileSync(out, JSON.stringify({ summary, spans, rows }, null, 1));
process.exit(0);
