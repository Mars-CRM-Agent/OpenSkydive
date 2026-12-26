#!/usr/bin/env node
// Makes the voice-direct takes (corpus.json) on macOS: each part spoken with `say`, placed on a 16 kHz mono timeline
// (1 s of silence first), optional pink noise at an SNR, written as 16-bit WAV, plus takes.json with each part's
// start and end (seconds into the file; the end includes say's short tail), which run.js measures from.
//   node bench/voice-direct/make.js --out <dir>
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out");
if (!out) { console.error("usage: node bench/voice-direct/make.js --out <dir>"); process.exit(2); }
mkdirSync(out, { recursive: true });
const corpus = JSON.parse(readFileSync(new URL("./corpus.json", import.meta.url), "utf8"));
const ff = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const LEAD = 1;

const takes = [];
for (const t of corpus.takes) {
  const parts = t.parts.map((p, i) => {
    const aiff = join(out, `${t.id}-${i}.aiff`), wav = join(out, `${t.id}-${i}.wav`);
    execFileSync("say", ["-v", p.voice, "-o", aiff, p.text]);
    ff("-i", aiff, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav);
    const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav]).toString());
    return { ...p, wav, dur };
  });
  // Timeline: part 0 at LEAD; a later part at its `start` (seconds after part 0 began) or right after the one before.
  let at = LEAD;
  const placed = parts.map((p, i) => { const s = i === 0 ? LEAD : (p.start != null ? LEAD + p.start : at + 0.8); at = s + p.dur; return { ...p, at: s }; });
  const total = at + 1.5;
  const inputs = placed.flatMap((p) => ["-i", p.wav]);
  const delays = placed.map((p, i) => `[${i}]adelay=${Math.round(p.at * 1000)}|${Math.round(p.at * 1000)},apad=whole_dur=${total}[a${i}]`).join(";");
  const mix = `${delays};${placed.map((_, i) => `[a${i}]`).join("")}amix=inputs=${placed.length}:normalize=0[v]`;
  const file = join(out, `${t.id}.wav`);
  if (t.noise) {
    // Pink noise at the SNR below the speech level (speech is about -20 dBFS from say).
    const level = -20 - t.noise.snr_db;
    ff(...inputs, "-f", "lavfi", "-t", String(total), "-i", `anoisesrc=c=pink:r=16000:a=1`,
      "-filter_complex", `${mix};[${placed.length}]volume=${level}dB[n];[v][n]amix=inputs=2:normalize=0[m]`, "-map", "[m]", "-t", String(total), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", file);
  } else ff(...inputs, "-filter_complex", mix, "-map", "[v]", "-t", String(total), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", file);
  takes.push({ id: t.id, file: `${t.id}.wav`, seconds: total, parts: placed.map((p) => ({ text: p.text, voice: p.voice, start: +p.at.toFixed(2), end: +(p.at + p.dur).toFixed(2) })) });
  console.log(`${t.id}: ${total.toFixed(1)} s, ${placed.map((p) => `${p.at.toFixed(1)}-${(p.at + p.dur).toFixed(1)}`).join(", ")}`);
}
writeFileSync(join(out, "takes.json"), JSON.stringify({ corpus: corpus.takes, takes }, null, 2));
