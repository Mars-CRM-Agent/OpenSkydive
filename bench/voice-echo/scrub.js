// Removes what people in the room said (score.js whose "room") from a run, and lists those trials in voided.json
// (score.js leaves them out). Only the room takes themselves are touched: in proxy.jsonl and score.json the records
// whose text is that take, in the plain logs only exact copies of a take of 4 characters or more, so the user's
// lines, numbers and timestamps are never rewritten. Usage: node scrub.js <run dir>
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MARK = "[room speech removed]";
const dir = process.argv[2];
const score = JSON.parse(readFileSync(join(dir, "score.json"), "utf8"));
const room = new Set(), voided = new Set();
for (const r of score.rows) for (const t of [...r.takes, ...r.tasks]) if (t.whose === "room") { voided.add(r.id); if (t.text && t.text !== MARK) room.add(t.text); }
for (const r of score.rows) for (const t of [...r.takes, ...r.tasks]) if (t.whose === "room") t.text = MARK;
writeFileSync(join(dir, "score.json"), JSON.stringify(score, null, 2));

const jsonl = join(dir, "proxy.jsonl");
if (existsSync(jsonl)) {
  const lines = readFileSync(jsonl, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  for (const o of lines) for (const k of ["text", "instruction"]) if (room.has(o[k])) o[k] = MARK;
  writeFileSync(jsonl, lines.map((o) => JSON.stringify(o)).join("\n") + "\n");
}
const files = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : [p]; });
const long = [...room].filter((t) => [...t].length >= 4);
for (const f of files(dir)) {
  if (!/\.(log|out|txt)$/.test(f)) continue;
  const s = readFileSync(f, "utf8");
  const t = long.reduce((acc, x) => acc.split(x).join(MARK), s);
  if (t !== s) writeFileSync(f, t);
}
writeFileSync(join(dir, "voided.json"), JSON.stringify([...voided]));
console.log(`scrub: ${room.size} room takes removed; voided trials ${JSON.stringify([...voided])}`);
