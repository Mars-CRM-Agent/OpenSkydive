#!/usr/bin/env node
// Speaks every line of bench/asr/corpus.json with macOS voices into 16 kHz mono PCM16 WAV files, with 0.6 s of
// silence before and 1.2 s after (a take starts before the user speaks and ends after a pause). Writes
// <dir>/manifest.json for run.js.
//   node bench/asr/make.js --out <dir> [--voices zh:Tingting,zh:Flo (Chinese (China mainland)),en:Zoe (Premium)]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
if (!arg("out")) { console.error("usage: node bench/asr/make.js --out <dir> [--voices lang:Voice,...]"); process.exit(2); }
const out = resolve(arg("out"));
const corpus = JSON.parse(readFileSync(new URL("corpus.json", import.meta.url), "utf8"));
const voices = arg("voices", "zh:Tingting,zh:Flo (Chinese (China mainland)),en:Zoe (Premium),en:Eddy (English (US))")
  .split(",").map((v) => { const [lang, ...name] = v.split(":"); return { lang, name: name.join(":") }; });
const slug = (s) => s.replace(/\s*\(.*$/, "").toLowerCase();

mkdirSync(out, { recursive: true });
const clips = [];
for (const v of voices) {
  for (const line of corpus.lines.filter((l) => l.lang === v.lang)) {
    const file = `${line.id}.${slug(v.name)}.wav`;
    const path = join(out, file);
    if (!existsSync(path)) {
      execFileSync("say", ["-v", v.name, "-r", "180", "-o", `${path}.aiff`, line.text]);
      execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", `${path}.aiff`, "-af",
        "adelay=600:all=1,apad=pad_dur=1.2", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", path]);
      execFileSync("rm", [`${path}.aiff`]);
    }
    clips.push({ ...line, voice: v.name, file });
  }
}
writeFileSync(join(out, "manifest.json"), JSON.stringify({ made: new Date().toISOString(), clips }, null, 2));
console.log(`${clips.length} clips in ${out}`);
