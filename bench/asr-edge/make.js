#!/usr/bin/env node
// Speaks every line of bench/asr-edge/corpus.json with macOS voices into 16 kHz mono PCM16 WAV files, with 0.6 s
// of silence before and 1.0 s after, and writes a copy of each with pink noise at about 15 dB SNR (a fan or an
// office). No person is recorded. Writes <dir>/manifest.json for run.js.
//   node bench/asr-edge/make.js --out <dir> [--voices "zh:Tingting,en:Flo (English (US))"] [--no-noise]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
if (!arg("out")) { console.error("usage: node bench/asr-edge/make.js --out <dir> [--voices lang:Voice,...] [--no-noise]"); process.exit(2); }
const out = resolve(arg("out"));
const corpus = JSON.parse(readFileSync(new URL("corpus.json", import.meta.url), "utf8"));
const DEFAULT_VOICES = "zh:Tingting,zh:Eddy (Chinese (China mainland)),zh:Grandpa (Chinese (China mainland)),"
  + "en:Flo (English (US)),en:Eddy (English (US))";
const voices = arg("voices", DEFAULT_VOICES).split(",").map((v) => { const [lang, ...name] = v.split(":"); return { lang, name: name.join(":") }; });
const noise = !process.argv.includes("--no-noise");
const slug = (s) => s.replace(/\s*\(.*$/, "").toLowerCase();
const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

mkdirSync(out, { recursive: true });
const clips = [];
for (const v of voices) {
  for (const line of corpus.lines.filter((l) => l.lang === v.lang)) {
    const file = `${line.id}.${slug(v.name)}.wav`;
    const path = join(out, file);
    if (!existsSync(path)) {
      execFileSync("say", ["-v", v.name, "-r", "185", "-o", `${path}.aiff`, line.text]);
      ff(["-i", `${path}.aiff`, "-af", "adelay=600:all=1,apad=pad_dur=1.0,loudnorm=I=-23", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", path]);
      rmSync(`${path}.aiff`);
    }
    clips.push({ ...line, voice: v.name, noise: false, file });
    if (!noise) continue;
    const noisy = file.replace(/\.wav$/, ".noise.wav");
    if (!existsSync(join(out, noisy))) {
      // Speech at -23 LUFS, pink noise at about -38 dBFS RMS: roughly 15 dB SNR.
      ff(["-i", path, "-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.02:sample_rate=16000:seed=7",
        "-filter_complex", "[0][1]amix=inputs=2:duration=first:normalize=0", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", join(out, noisy)]);
    }
    clips.push({ ...line, voice: v.name, noise: true, file: noisy });
  }
}
writeFileSync(join(out, "manifest.json"), JSON.stringify({ made: new Date().toISOString(), words: corpus.words, clips }, null, 2));
console.log(`${clips.length} clips in ${out}`);
