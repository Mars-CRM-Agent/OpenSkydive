#!/usr/bin/env node
// Recorded takes of the narration script (script.js), made on a Mac with `say` (16 kHz mono PCM16 WAV), and takes.json.
// The same clips serve macOS and Windows: Mars Voice recognizes them in the service, not in the app.
//   node bench/narration/make-clips.js --out <dir> [--voice Tingting]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SCRIPT } from "./script.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out"), voice = arg("voice", "Tingting");
if (!out) { console.error("usage: make-clips.js --out <dir>"); process.exit(2); }
mkdirSync(out, { recursive: true });
const takes = SCRIPT.map(({ kind, text }, i) => {
  const name = `${String(i).padStart(2, "0")}-${kind}`, file = `${name}.wav`;
  execFileSync("say", ["-v", voice, "-o", join(out, file), "--file-format=WAVE", "--data-format=LEI16@16000", text]);
  return { name, file, kind, text };
});
writeFileSync(join(out, "takes.json"), JSON.stringify({ takes }, null, 1));
console.log(`${takes.length} takes in ${out}`);
