// Cuts a Mac round's microphone (mic.pcm, from mic-tap.js; a round without echo cancellation, so the room's echo is
// in it) into one WAV per trial, from the trial's mark to the next, for run.js --replay on Windows. A trial in which
// someone else in the room was heard (score.js "room") is left out, so no bystander's words go further.
//   node replay-cut.js <Mac run dir> <out dir>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, out] = process.argv.slice(2);
const events = readFileSync(join(dir, "proxy.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const tap = events.find((e) => e.kind === "mictap");
if (!tap) throw new Error(`${dir} has no microphone tap (mic.pcm from mic-tap.js)`);
const marks = events.filter((e) => e.kind === "mark" && (e.trial || e.end || e.session));
const rows = JSON.parse(readFileSync(join(dir, "score.json"), "utf8")).rows;
const room = new Set(rows.filter((r) => r.takes.some((x) => x.whose === "room")).map((r) => r.id));
const pcm = readFileSync(join(dir, "mic.pcm"));
const at = (ms) => Math.max(0, Math.min(pcm.length, Math.round(((ms - tap.t0) / 1000) * tap.rate) * 2));
mkdirSync(out, { recursive: true });
const kept = [], left = [];
marks.forEach((m, i) => {
  if (!m.trial) return;
  if (room.has(m.trial)) return left.push(m.trial);
  const next = marks[i + 1]?.at ?? m.at + 15000;
  const body = pcm.subarray(at(m.at), at(next));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + body.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(tap.rate, 24); head.writeUInt32LE(tap.rate * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(body.length, 40);
  writeFileSync(join(out, `${m.trial}.wav`), Buffer.concat([head, body]));
  kept.push(m.trial);
});
writeFileSync(join(out, "replay.json"), JSON.stringify({ from: dir, kept, left_out_room: left }, null, 2));
console.log(`${kept.length} trials cut, ${left.length} left out (someone else in the room): ${left.join(" ")}`);
