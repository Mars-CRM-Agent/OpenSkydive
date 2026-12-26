#!/usr/bin/env node
// Clips for app-run.js, made on a Mac (say -v Tingting, ffmpeg): per round, one 16 kHz mono WAV per take, led by its
// gap of quiet (the macOS app plays take n from file n, OPENSKYDIVE_VOICE_FILE), and one timeline WAV of the whole
// round (the Windows app plays one file into continuous voice mode). Writes <out>/r<n>/takes.json too.
//   node bench/narration/app-clips.js --out <dir> [--rounds 5]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { roundTakes } from "./app-script.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out"), rounds = Number(arg("rounds", 5));
const ff = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const secs = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());

for (let r = 1; r <= rounds; r++) {
  const dir = join(out, `r${r}`); mkdirSync(dir, { recursive: true });
  const takes = roundTakes(r);
  let at = 0;
  for (const [i, t] of takes.entries()) {
    const aiff = join(dir, `${i}.aiff`), wav = join(dir, `${i}-${t.name}.wav`);
    execFileSync("say", ["-v", "Tingting", "-o", aiff, t.text]);
    ff("-f", "lavfi", "-t", String(t.gap), "-i", "anullsrc=r=16000:cl=mono", "-i", aiff, "-filter_complex", "[1:a]aresample=16000,aformat=channel_layouts=mono[s];[0:a][s]concat=n=2:v=0:a=1", "-c:a", "pcm_s16le", wav);
    t.file = `${i}-${t.name}.wav`; t.at = at + t.gap; at += secs(wav) + 2; // the timeline leaves 2 s after each line for the take to end
  }
  // Timeline: each line at its `at`, as one file (Windows).
  const inputs = takes.flatMap((t) => ["-i", join(dir, t.file)]);
  const chain = takes.map((t, i) => `[${i}:a]adelay=${Math.round((t.at - t.gap) * 1000)}[a${i}]`).join(";");
  ff(...inputs, "-filter_complex", `${chain};${takes.map((_, i) => `[a${i}]`).join("")}amix=inputs=${takes.length}:normalize=0[m]`, "-map", "[m]", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", join(dir, "timeline.wav"));
  writeFileSync(join(dir, "takes.json"), JSON.stringify({ round: r, takes: takes.map(({ name, kind, text, gap, file, at }) => ({ name, kind, text, gap, file, at })) }, null, 1));
  execFileSync("sh", ["-c", `rm -f '${dir}'/*.aiff`]);
}
console.log(`clips in ${out}`);
