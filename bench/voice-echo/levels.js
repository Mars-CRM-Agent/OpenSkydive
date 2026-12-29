// Level per trial window of mic.pcm (the app's recognizer input): node bench/voice-echo/levels.js <run dir> <from trial>
import { readFileSync } from "node:fs";
const [dir, from] = process.argv.slice(2);
const ev = readFileSync(`${dir}/proxy.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const tap = ev.find((e) => e.kind === "mictap"); const pcm = readFileSync(`${dir}/mic.pcm`);
const marks = ev.filter((e) => e.kind === "mark" && e.trial);
const db = (a, b) => { let s = 0, n = 0, pk = 0; for (let i = a; i < b && i * 2 + 1 < pcm.length; i++) { const v = pcm.readInt16LE(i * 2); s += v * v; n++; pk = Math.max(pk, Math.abs(v)); } return [(10 * Math.log10(s / Math.max(1, n) / 32768 / 32768 + 1e-12)).toFixed(1), (20 * Math.log10(pk / 32768 + 1e-9)).toFixed(1)]; };
for (let i = 0; i < marks.length; i++) { const m = marks[i]; if (m.trial < Number(from)) continue;
  const a = Math.round((m.at - tap.t0) / 1000 * 16000), b = Math.round(((marks[i + 1]?.at ?? m.at + 12000) - tap.t0) / 1000 * 16000);
  const [rms, peak] = db(a, b); console.log(m.trial, m.set, "rms", rms, "peak", peak); }
