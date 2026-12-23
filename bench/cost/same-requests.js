#!/usr/bin/env node
// Whether two sides of a switch comparison sent the same model requests (bench/cost/capture-requests.js).
//   node bench/cost/same-requests.js <runs.jsonl> <capture dir> --task <scenario> [--a base] [--b both]
// Each run of the task gets the requests sent between its start and its end; runs of the two sides are
// paired by rep. Per request pair it compares, byte for byte:
//   - fixed: the system prompt and the tool schemas (all the switches can change), with the "Recent tasks"
//     block masked: it lists the host's last tasks, so it changes after every run on either side;
//   - shape: the roles of the messages and the names of the tool calls in them;
//   - all: the whole body, with what differs between any two runs masked: tool timings "(<n> ms)", image
//     data, and the receipt and task ids.
// Prints one line per pair and a total; exit 1 when any fixed part differs.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const [file, dir] = process.argv.slice(2);
const opt = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const task = opt("task"), A = opt("a", "base"), B = opt("b", "both");
const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.scenario === task);
const caps = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => ({ t: Number(f.split("-")[0]), f })).sort((x, y) => x.t - y.t || (x.f < y.f ? -1 : 1));
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const RECENT = /\nRecent tasks, newest last[^\n]*(\n- [^\n]*)*/g;
const noRecent = (m) => (typeof m.content === "string" ? { ...m, content: m.content.replace(RECENT, "\nRecent tasks: (masked)") } : m);
const masked = (s) => s.replace(/Recent tasks, newest last[^"]*?(\\n\\n|")/g, "Recent tasks: (masked)$1").replace(/\(\d+ ms\)/g, "(N ms)").replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, "data:image;IMG").replace(/"(osd_call|osd_task|id)":"[^"]*"/g, '"$1":"X"');
function sent(row) {
  const t0 = Date.parse(row.started_at), t1 = t0 + row.run_ms + 1000;
  return caps.filter((c) => c.t >= t0 && c.t <= t1).map((c) => {
    const body = readFileSync(join(dir, c.f), "utf8"), j = JSON.parse(body);
    const sys = (j.messages ?? []).filter((m) => m.role === "system").map(noRecent);
    const shape = (j.messages ?? []).map((m) => [m.role, ...(m.tool_calls ?? []).map((c) => c.function?.name)].join(":")).join(" ");
    return { fixed: sha(JSON.stringify({ system: sys, system2: j.system ?? null, tools: j.tools ?? null })), shape: sha(shape), all: sha(masked(body)) };
  });
}
let bad = 0, pairs = 0, same = 0, shapes = 0;
for (const a of rows.filter((r) => r.side === A)) {
  const b = rows.find((r) => r.side === B && r.rep === a.rep);
  if (!b) continue;
  const x = sent(a), y = sent(b);
  const n = Math.max(x.length, y.length);
  const fixed = x.length === y.length && x.every((r, i) => r.fixed === y[i].fixed);
  const shaped = x.length === y.length && x.every((r, i) => r.shape === y[i].shape);
  const all = x.length === y.length && x.every((r, i) => r.all === y[i].all);
  pairs++; if (!fixed) bad++; if (all) same++; if (shaped) shapes++;
  console.log(`rep ${a.rep}: ${x.length} vs ${y.length} requests; system+tools ${fixed ? "identical" : "DIFFERENT"}; shape ${shaped ? "identical" : "differs"}; masked body ${all ? "identical" : "differs"} [${x.map((r) => r.fixed).join(",")}] [${y.map((r) => r.fixed).join(",")}]`);
}
console.log(`${task}: ${pairs} pairs; system+tools identical in ${pairs - bad}; shape identical in ${shapes}; whole masked body identical in ${same}`);
process.exit(bad ? 1 : 0);
