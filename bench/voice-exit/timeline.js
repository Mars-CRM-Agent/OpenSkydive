// One case's takes (cases.js) spoken by `say` and joined with their leading silences into a single 16 kHz mono 16-bit
// WAV with a plain 44-byte header. Both runners play it as one take: in voice mode a take stays open while a task
// runs, so words said during the task arrive in the same take, as they would from a microphone.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

export const RATE = 16000;
const ms = (bytes) => Math.round((bytes / 2 / RATE) * 1000);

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

export function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** { data: WAV bytes, marks: [{ start, end }] in ms from the file's start, exitEnd }. `warm`: silence before the first words. */
export function timeline(c, { warm = 300 } = {}) {
  const parts = [], marks = [];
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
  return { data: wav(Buffer.concat(parts)), marks, exitEnd: marks[c.exitAt ?? c.takes.length - 1].end };
}
