#!/usr/bin/env node
// Runs every on-device model (the installed catalog and the hand-downloaded candidates, candidates.js) over the
// clip set (make.js), one model at a time in its own process, and writes the per-clip results and a summary.
// LLM-based models with a word list (Qwen3-ASR, Fun-ASR-Nano) also run with the corpus' product words.
//   node bench/asr-edge/run.js <set dir> --runtime <sherpa-onnx runtime dir> --installed <models dir>
//        [--models <candidates dir>] [--only id,id] [--threads 2] [--json <out.json>]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { models } from "./candidates.js";
import { summarise } from "./score.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const set = resolve(process.argv[2] ?? "");
const words = JSON.parse(readFileSync(join(set, "manifest.json"), "utf8")).words ?? [];
const only = arg("only") ? arg("only").split(",") : null;
const list = models(resolve(arg("installed", "")), resolve(arg("models", "."))).filter((m) => !only || only.includes(m.id));
const tmp = mkdtempSync(join(tmpdir(), "asr-edge-"));
const script = fileURLToPath(new URL("model.js", import.meta.url));

const results = [];
for (const m of list) {
  for (const hotwords of m.hotwords ? [null, words.join(",")] : [null]) {
    const spec = join(tmp, `${m.id}.json`);
    writeFileSync(spec, JSON.stringify({ runtime: resolve(arg("runtime")), set, model: m, hotwords, threads: Number(arg("threads", 2)) }));
    process.stderr.write(`${m.id}${hotwords ? "+hotwords" : ""} … `);
    try {
      const r = JSON.parse(execFileSync(process.execPath, [script, spec], { maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] }).toString());
      r.summary = summarise(r.rows);
      r.clean = summarise(r.rows.filter((x) => !x.noise));
      r.noisy = summarise(r.rows.filter((x) => x.noise));
      results.push(r);
      const s = r.summary;
      process.stderr.write(`CER ${(s.cer * 100).toFixed(1)}%, words ${s.wordHits}/${s.words}, first ${s.firstMs} ms, final ${s.finalMs} ms, `
        + `cpu ${r.cpuPerAudioSec.toFixed(2)} s/s, peak ${r.peakRssMB} MB\n`);
    } catch (e) {
      process.stderr.write(`failed: ${e.message.split("\n")[0]}\n`);
      results.push({ id: m.id, name: m.name, error: e.message.split("\n")[0] });
    }
  }
}
if (arg("json")) writeFileSync(arg("json"), JSON.stringify({ ran: new Date().toISOString(), set, results }, null, 1));
