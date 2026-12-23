#!/usr/bin/env node
// Runs the clip set (make.js) through a recognizer of the running service in real time, as the apps stream the
// microphone: 100 ms of audio every 100 ms, "Done" 300 ms after speech ends (a push-to-talk release). Meant for
// Mars Voice (model=mars, billed to the signed-in account's credits) but takes any model id. firstMs: speech
// onset to the first text; finalMs: "Done" to the end of the take. Uses the product words as phrases.
//   node bench/asr-edge/cloud.js <set dir> [--model mars] [--fallback auto|<id>] [--prefer local] [--port 18790] [--parallel 4] [--only id] [--json out]
// --prefer local with --fallback runs the take on-device first, as the apps do with "Listen on this computer first".
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { connectWebSocket } from "../../src/voice/ws.js";
import { cer, has, speechSpan, summarise, wavSamples } from "./score.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const dir = resolve(process.argv[2] ?? "");
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const clips = manifest.clips.filter((c) => !arg("only") || c.id.includes(arg("only")));
const model = arg("model", "mars"), port = Number(arg("port", 18790));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(clip) {
  const s = wavSamples(readFileSync(join(dir, clip.file)));
  const { onset, end } = speechSpan(s);
  const q = new URLSearchParams({ model, locale: clip.lang === "zh" ? "zh-CN" : "en-US", phrases: (manifest.words ?? []).join(",") });
  if (arg("fallback")) q.set("fallback", arg("fallback"));
  if (arg("prefer")) q.set("prefer", arg("prefer"));
  const ws = await connectWebSocket(`ws://127.0.0.1:${port}/voice/stream?${q}`);
  const t0 = Date.now();
  let finals = [], partial = "", firstMs = null, doneAt = 0, notice = null, error = null;
  const over = new Promise((res) => {
    ws.on("message", (m) => {
      const r = JSON.parse(m);
      if (r.notice) { notice = r.model; return; }
      if (r.error) { error = r.error; res(); return; }
      const t = (r.text ?? "").trim();
      if (t && t !== "…" && firstMs == null) firstMs = Date.now() - t0 - onset;
      if (r.is_final) { if (t) finals.push(t); partial = ""; } else partial = t;
      if (r.is_eof) res();
    });
    ws.on("close", res);
  });
  const stopAt = Math.min(s.length, Math.round((end + 300) * 16));
  for (let i = 0; i < stopAt; i += 1600) {
    const chunk = s.slice(i, Math.min(i + 1600, stopAt));
    ws.sendBinary(Buffer.from(chunk.buffer));
    await sleep(Math.max(0, t0 + ((i + 1600) / 16) - Date.now()));
  }
  doneAt = Date.now();
  ws.send("Done");
  await Promise.race([over, sleep(30000)]);
  ws.close();
  const text = finals.join(" ") || partial;
  const { errors, chars } = cer(clip.text, text);
  return { id: clip.id, voice: clip.voice, noise: clip.noise, lang: clip.lang, ref: clip.text, text, errors, chars, notice, error,
    words: clip.words.map((w) => ({ word: w, hit: has(text, w) })), firstMs: firstMs == null ? null : Math.round(firstMs), finalMs: Date.now() - doneAt };
}

const rows = [];
const queue = [...clips];
await Promise.all(Array.from({ length: Number(arg("parallel", 4)) }, async () => {
  while (queue.length) {
    const c = queue.shift();
    try { rows.push(await run(c)); } catch (e) { rows.push({ id: c.id, error: e.message, errors: 0, chars: 0, words: [] }); }
    process.stderr.write(".");
  }
}));
const summary = summarise(rows.filter((r) => !r.error || r.text));
console.error(`\n${model}: CER ${(summary.cer * 100).toFixed(1)}%, words ${summary.wordHits}/${summary.words}, first ${summary.firstMs} ms, final ${summary.finalMs} ms, errors ${rows.filter((r) => r.error).length}`);
if (arg("json")) writeFileSync(arg("json"), JSON.stringify({ ran: new Date().toISOString(), id: model, rows, summary,
  clean: summarise(rows.filter((r) => !r.noise)), noisy: summarise(rows.filter((r) => r.noise)) }, null, 1));
