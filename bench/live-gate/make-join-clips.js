#!/usr/bin/env node
// Recorded takes for the join bench on audio (stream.js): every join-cases.js take as a 16 kHz mono PCM16 WAV made
// on a Mac with `say` (Tingting for Chinese, Samantha for English), named <take>.wav.
//   node bench/live-gate/make-join-clips.js --out <dir>
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { allTakes } from "./join-cases.js";

const i = process.argv.indexOf("--out"), out = i > 0 ? process.argv[i + 1] : null;
if (!out) { console.error("--out <dir> is required"); process.exit(2); }
mkdirSync(out, { recursive: true });
const takes = allTakes();
for (const t of takes) execFileSync("say", ["-v", t.lang === "en" ? "Samantha" : "Tingting", "-o", join(out, `${t.name}.wav`), "--file-format=WAVE", "--data-format=LEI16@16000", t.text]);
console.log(`${takes.length} takes in ${out}`);
