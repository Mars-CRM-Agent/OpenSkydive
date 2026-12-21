#!/usr/bin/env node
// Runs one on-device model over the clip set in this process, so its CPU time and peak memory are its own, and
// prints one JSON object. Streaming (online) models get 100 ms chunks as the microphone sends them; the first-text
// latency is the audio time from speech onset to the chunk that first shows text, plus the decode lag. Whole-
// utterance (offline) models decode each clip once the speaker stops, as push-to-talk does on key release: their
// first text is the final text. finalMs is the time from the end of speech to the final text: for streaming
// models the trailing audio still to decode plus the closing decode, for offline ones the whole decode.
//   node bench/asr-edge/model.js <spec.json>   spec: { runtime, set, model: {..}, hotwords: "a,b" | null, threads }
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { cer, has, speechSpan, wavSamples } from "./score.js";

const spec = JSON.parse(readFileSync(process.argv[2], "utf8"));
const require = createRequire(join(spec.runtime, "node_modules", "bench.cjs"));
const sherpa = require("sherpa-onnx-node");
const RATE = 16000, CHUNK = 1600;
const { model } = spec;

const modelConfig = structuredClone(model.modelConfig);
if (spec.hotwords) for (const k of ["qwen3Asr", "funasrNano"]) if (modelConfig[k]) modelConfig[k].hotwords = spec.hotwords;
const common = { featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { ...modelConfig, numThreads: spec.threads ?? 2, provider: "cpu", debug: 0 },
  decodingMethod: "greedy_search" };

const cpu0 = process.cpuUsage();
const t0 = performance.now();
const rec = model.mode === "online"
  ? new sherpa.OnlineRecognizer({ ...common, enableEndpoint: false })
  : new sherpa.OfflineRecognizer(common);
const loadMs = performance.now() - t0;
const rssLoaded = process.memoryUsage().rss;

const manifest = JSON.parse(readFileSync(join(spec.set, "manifest.json"), "utf8"));
const rows = [];
let audioSec = 0;
for (const clip of manifest.clips) {
  if (model.languages && !model.languages.includes(clip.lang)) continue;
  const s = wavSamples(readFileSync(join(spec.set, clip.file)));
  audioSec += s.length / RATE;
  const { onset, end } = speechSpan(s);
  let text = "", firstMs = null, finalMs;
  if (model.mode === "online") {
    const st = rec.createStream();
    let lag = 0;
    for (let i = 0; i < s.length; i += CHUNK) {
      const a = performance.now();
      st.acceptWaveform({ samples: s.subarray(i, i + CHUNK), sampleRate: RATE });
      while (rec.isReady(st)) rec.decode(st);
      const t = rec.getResult(st).text.trim();
      const spent = performance.now() - a;
      lag = Math.max(0, lag + spent - 100);
      const at = ((i + CHUNK) / RATE) * 1000;
      if (t && firstMs == null) firstMs = at - onset + spent + lag;
      text = t;
    }
    // Key release: the closing decode, plus any lag the live chunks left.
    const a = performance.now();
    st.acceptWaveform({ samples: new Float32Array(RATE / 2), sampleRate: RATE });
    st.inputFinished();
    while (rec.isReady(st)) rec.decode(st);
    text = rec.getResult(st).text.trim();
    finalMs = (performance.now() - a) + lag;
  } else {
    const a = performance.now();
    const st = rec.createStream();
    st.acceptWaveform({ samples: s, sampleRate: RATE });
    rec.decode(st);
    text = rec.getResult(st).text.trim();
    finalMs = performance.now() - a;
    firstMs = end - onset + finalMs;
  }
  const { errors, chars } = cer(clip.text, text);
  rows.push({ id: clip.id, voice: clip.voice, noise: clip.noise, lang: clip.lang, ref: clip.text, text, errors, chars,
    words: clip.words.map((w) => ({ word: w, hit: has(text, w) })), firstMs: firstMs == null ? null : Math.round(firstMs), finalMs: Math.round(finalMs) });
}
const cpu = process.cpuUsage(cpu0);
console.log(JSON.stringify({
  id: model.id + (spec.hotwords ? "+hotwords" : ""), name: model.name, license: model.license, mode: model.mode, catalog: model.catalog,
  platform: `${process.platform}-${process.arch}`, threads: spec.threads ?? 2, loadMs: Math.round(loadMs),
  rssLoadedMB: Math.round(rssLoaded / 1048576), peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
  cpuPerAudioSec: (cpu.user + cpu.system) / 1e6 / Math.max(1, audioSec), audioSec, rows,
}));
