#!/usr/bin/env node
// Makes the Windows timeline WAVs for win.ps1 on a Mac (timeline.js), plus manifest.json with where the exit words
// end in each file.
//   node bench/voice-exit/clips.js <out dir> [--warm <ms>]
// --warm: silence before the first words (default 300 ms). An on-device engine loads its model when the take opens
// (about 17 s for x-asr-zh-en on the ROG) and the scripted microphone plays in real time, so words before that are lost.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { CASES } from "./cases.js";
import { timeline } from "./timeline.js";

const out = process.argv[2];
const warm = Number(process.argv[process.argv.indexOf("--warm") + 1]) || 300;
if (!out) { console.error("usage: clips.js <out dir>"); process.exit(2); }
mkdirSync(out, { recursive: true });

const manifest = CASES.map((c) => {
  const { data, marks, exitEnd } = timeline(c, { warm });
  const file = `${c.id}.wav`;
  writeFileSync(join(out, file), data);
  return { id: c.id, file, expect: c.expect, speak: !!c.speak, needsRun: c.needsRun ?? null, offline: !!c.offline, seconds: c.seconds ?? 45,
    firstWords: marks[0].start, exitEnd, marks };
});
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`${manifest.length} clips in ${out}`);
