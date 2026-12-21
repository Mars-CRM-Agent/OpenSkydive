#!/usr/bin/env node
// Runs the product-word voice set (make.js) through the recognizers the apps use and scores them: each clip is
// streamed in real time, 100 ms at a time, as the microphone would. Engines: any model id of the service's
// /voice/stream (mars = Mars Voice, x-asr-zh-en, sense-voice, ...) and doubao (direct, needs DOUBAO_API_KEY).
// Each runs with the vocabulary before this change ("old") and after it ("new"), sent as Mars Voice phrases or
// Doubao hotwords (local models take no vocabulary). Scores: product words kept, character error rate, and the
// time from speech onset to the first text naming the line's first word (what an early action can start on).
//   node bench/asr/run.js <set dir> [--engines mars,x-asr-zh-en,doubao] [--vocab old,new] [--port 18790]
//                         [--only <id part>] [--parallel 2] [--json <file>]
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { connectWebSocket } from "../../src/voice/ws.js";
import { openDoubao } from "./doubao.js";
import { VOCAB } from "./vocab.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const dir = resolve(process.argv[2] ?? "");
const clips = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).clips
  .filter((c) => !arg("only") || c.id.includes(arg("only")));
const engines = arg("engines", "mars,x-asr-zh-en").split(",");
const vocabs = arg("vocab", "old,new").split(",");
const port = Number(arg("port", 18790));
const CHUNK = 1600; // 100 ms at 16 kHz
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function samples(file) {
  const b = readFileSync(join(dir, file)).subarray(44);
  const out = new Float32Array(b.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2) / 32768;
  return out;
}

// Speech onset in ms: the first 20 ms frame clearly above the silence the clip starts with.
function onset(s) {
  for (let i = 0; i + 320 <= s.length; i += 320) {
    let sum = 0;
    for (let j = i; j < i + 320; j++) sum += s[j] * s[j];
    if (Math.sqrt(sum / 320) > 0.01) return (i / 16000) * 1000;
  }
  return 0;
}

const norm = (t) => t.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
function cer(ref, hyp) {
  const a = [...norm(ref)], b = [...norm(hyp)];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] / Math.max(1, a.length);
}
const has = (text, word) => norm(text).includes(norm(word));

// Streams one clip; resolves { text, events: [{ms, text, final}] } with ms from the first audio sent.
async function stream(engine, vocab, clip) {
  const s = samples(clip.file);
  const events = [];
  const t0 = Date.now();
  let finals = [], partial = "";
  let done;
  const ended = new Promise((r) => { done = r; });
  let send, end;
  if (engine === "doubao") {
    const d = await openDoubao(process.env.DOUBAO_API_KEY, vocab, (text, final) => {
      events.push({ ms: Date.now() - t0, text, final }); partial = text;
    }, () => done());
    send = (chunk) => { const p = Buffer.alloc(chunk.length * 2); chunk.forEach((x, i) => p.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), i * 2)); d.send(p); };
    end = () => d.end();
  } else {
    const q = new URLSearchParams({ model: engine });
    if (engine === "mars") { q.set("locale", clip.lang === "zh" ? "zh-CN" : "en-US"); if (vocab.length) q.set("phrases", vocab.join(",")); }
    const ws = await connectWebSocket(`ws://127.0.0.1:${port}/voice/stream?${q}`);
    ws.on("message", (m) => {
      if (typeof m !== "string") return;
      const r = JSON.parse(m);
      if (r.error) { events.push({ ms: Date.now() - t0, error: r.error }); done(); return; }
      if (r.text) events.push({ ms: Date.now() - t0, text: r.text, final: Boolean(r.is_final) });
      if (r.is_final && r.text) finals.push(r.text); else if (!r.is_final) partial = r.text ?? "";
      if (r.is_eof) done();
    });
    ws.on("close", () => done());
    send = (chunk) => ws.sendBinary(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    end = () => ws.send("Done");
  }
  for (let i = 0; i < s.length; i += CHUNK) {
    send(s.subarray(i, i + CHUNK));
    await sleep(Math.max(0, t0 + ((i + CHUNK) / 16) - Date.now()));
  }
  end();
  await Promise.race([ended, sleep(15000)]);
  const text = engine === "doubao" ? partial : finals.join("");
  return { text, events, onsetMs: onset(s), audioMs: (s.length / 16) };
}

async function score(engine, vname, clip) {
  const r = await stream(engine, VOCAB[vname], clip);
  const kept = clip.words.filter((w) => has(r.text, w)).length;
  const lead = clip.words[0];
  const seen = r.events.find((e) => e.text && has(e.text, lead));
  return {
    engine, vocab: vname, id: clip.id, voice: clip.voice, lang: clip.lang, ref: clip.text, text: r.text,
    words: clip.words.length, kept, cer: cer(clip.text, r.text),
    leadMs: seen ? Math.round(seen.ms - r.onsetMs) : null,
    lastMs: r.events.length ? Math.round(r.events.at(-1).ms - r.onsetMs) : null,
    error: r.events.find((e) => e.error)?.error,
  };
}

const jobs = [];
for (const engine of engines) for (const v of engine === "mars" || engine === "doubao" ? vocabs : ["none"]) for (const c of clips) jobs.push([engine, v, c]);
const results = [];
const parallel = Number(arg("parallel", 2));
await Promise.all(Array.from({ length: parallel }, async () => {
  while (jobs.length) {
    const [e, v, c] = jobs.shift();
    try { const r = await score(e, v, c); results.push(r); console.error(`${e}/${v} ${c.id} ${c.voice}: ${r.text} (${r.kept}/${r.words}${r.error ? ` ${r.error}` : ""})`); }
    catch (err) { console.error(`${e}/${v} ${c.id}: ${err.message}`); results.push({ engine: e, vocab: v, id: c.id, error: err.message, words: c.words.length, kept: 0, cer: 1 }); }
  }
}));

const groups = {};
for (const r of results) (groups[`${r.engine}/${r.vocab}`] ??= []).push(r);
const summary = Object.entries(groups).map(([k, rs]) => {
  const words = rs.reduce((a, r) => a + r.words, 0), kept = rs.reduce((a, r) => a + r.kept, 0);
  const leads = rs.map((r) => r.leadMs).filter((x) => x != null).sort((a, b) => a - b);
  return { set: k, clips: rs.length, words, kept, wordAccuracy: +(kept / words).toFixed(3),
    exact: rs.filter((r) => r.kept === r.words).length, cer: +(rs.reduce((a, r) => a + r.cer, 0) / rs.length).toFixed(3),
    leadMedianMs: leads.length ? leads[leads.length >> 1] : null, errors: rs.filter((r) => r.error).length };
});
console.table(summary);
if (arg("json")) writeFileSync(arg("json"), JSON.stringify({ at: new Date().toISOString(), summary, results }, null, 2));
