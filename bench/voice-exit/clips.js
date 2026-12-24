#!/usr/bin/env node
// Makes the Windows timeline WAVs for win.ps1 on a Mac: each case's takes (cases.js) spoken by `say`, joined with
// their leading silences into one 16 kHz mono 16-bit WAV with a plain 44-byte header (what the Windows scripted
// microphone reads), plus manifest.json with where the exit words end in each file.
//   node bench/voice-exit/clips.js <out dir> [--warm <ms>]
// --warm: silence before the first words (default 300 ms). An on-device engine loads its model when the take opens
// (about 17 s for x-asr-zh-en on the ROG) and the scripted microphone plays in real time, so words before that are lost.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CASES } from "./cases.js";

const RATE = 16000;
const out = process.argv[2];
const warm = Number(process.argv[process.argv.indexOf("--warm") + 1]) || 300;
if (!out) { console.error("usage: clips.js <out dir>"); process.exit(2); }
mkdirSync(out, { recursive: true });

/** The PCM samples of one `say` take (the WAV's data chunk). */
function spoken(text, voice) {
  const f = join(tmpdir(), `osd-exit-say-${process.pid}.wav`);
  execFileSync("say", ["-v", voice, "-o", f, "--file-format=WAVE", `--data-format=LEI16@${RATE}`, text]);
  const b = readFileSync(f);
  for (let i = 12; i + 8 <= b.length;) {
    const id = b.toString("ascii", i, i + 4), size = b.readUInt32LE(i + 4);
    if (id === "data") return b.subarray(i + 8, i + 8 + size);
    i += 8 + size + (size & 1);
  }
  throw new Error(`no data chunk in say output for ${text}`);
}

function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const ms = (bytes) => Math.round((bytes / 2 / RATE) * 1000);
const manifest = CASES.map((c) => {
  const parts = [];
  const marks = [];
  let at = 0;
  c.takes.forEach((t, i) => {
    const lead = Buffer.alloc(Math.round(((i === 0 ? warm : t.lead || 1500) / 1000) * RATE) * 2);
    const words = spoken(t.text, t.voice);
    parts.push(lead, words);
    at += lead.length;
    marks.push({ start: ms(at), end: ms(at + words.length) });
    at += words.length;
  });
  parts.push(Buffer.alloc(RATE * 2 * 3)); // trailing quiet: the take's pause detection ends the last words
  const file = `${c.id}.wav`;
  writeFileSync(join(out, file), wav(Buffer.concat(parts)));
  const exitAt = c.exitAt ?? c.takes.length - 1;
  return { id: c.id, file, expect: c.expect, speak: !!c.speak, running: !!c.running, offline: !!c.offline, seconds: c.seconds ?? 45,
    firstWords: marks[0].start, exitEnd: marks[exitAt].end, marks };
});
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`${manifest.length} clips in ${out}`);
