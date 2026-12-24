#!/usr/bin/env node
// Whether two sides of a switch comparison sent the same model requests (bench/cost/capture-requests.js).
//   node bench/cost/same-requests.js <runs.jsonl> <capture dir> --task <scenario> [--a base] [--b both] [--why]
// Each run of the task gets the requests sent between its start and the next run's start (pass the whole runs
// file, every task, so the next start is known); runs of the two sides are
// paired by rep. Per request pair it compares, byte for byte:
//   - fixed: the system prompt and the tool schemas (all the switches can change), with the "Recent tasks"
//     block masked: it lists the host's last tasks, so it changes after every run on either side;
//   - shape: the roles of the messages and the names of the tool calls in them;
//   - all: the whole body, with what differs between any two runs masked: tool timings "(<n> ms)", image
//     data, the receipt, task and tool-call ids, the open-window list and the model's thought signatures.
// Prints one line per pair and a total; exit 1 when any fixed part differs.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const [file, dir] = process.argv.slice(2);
const opt = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const task = opt("task"), A = opt("a", "base"), B = opt("b", "both");
const all = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const rows = all.filter((r) => r.scenario === task);
const starts = all.map((r) => Date.parse(r.started_at)).sort((x, y) => x - y);
const caps = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => ({ t: Number(f.split("-")[0]), f })).sort((x, y) => x.t - y.t || (x.f < y.f ? -1 : 1));
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const RECENT = /\nRecent tasks, newest last[^\n]*(\n- [^\n]*)*/g;
const noRecent = (m) => (typeof m.content === "string" ? { ...m, content: m.content.replace(RECENT, "\nRecent tasks: (masked)") } : m);
const SCREEN = /\[Screen: windows on screen, front first: [^\n]*\]\n/g;
// The whole body as the switches could change it: the open-window list (the host's desktop at that moment) and the
// model's own thought signatures echoed back are masked too, like the Recent tasks block.
const unsigned = (m) => (m.tool_calls ? { ...m, tool_calls: m.tool_calls.map(({ extra_content, ...c }) => c) } : m);
const unscreened = (m) => (typeof m.content === "string" ? { ...m, content: m.content.replace(SCREEN, "[Screen: (masked)]\n") } : m);
const bodyOf = (j) => JSON.stringify({ ...j, messages: (j.messages ?? []).map((m) => unsigned(unscreened(noRecent(m)))) });
const masked = (s) => s.replace(/\(\d+ ms\)/g, "(N ms)").replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, "data:image;IMG").replace(/"(osd_call|osd_task|id|tool_call_id)":"[^"]*"/g, '"$1":"X"');
function firstDiff(p, q) {
  let i = 0; while (i < p.length && p[i] === q[i]) i++;
  return `${JSON.stringify(p.slice(Math.max(0, i - 50), i + 50))} vs ${JSON.stringify(q.slice(Math.max(0, i - 50), i + 50))}`;
}
function sent(row) {
  // started_at comes before the run's setup, and run_ms times only the run itself, so a request is the run's when it
  // falls between its start and the next run's start in the file (at most 30 s after the run ends).
  const t0 = Date.parse(row.started_at), next = starts.find((t) => t > t0) ?? Infinity;
  const t1 = Math.min(next - 1, t0 + row.run_ms + 30000);
  return caps.filter((c) => c.t >= t0 && c.t <= t1).map((c) => {
    const body = readFileSync(join(dir, c.f), "utf8"), j = JSON.parse(body);
    const sys = (j.messages ?? []).filter((m) => m.role === "system").map(noRecent);
    const shape = (j.messages ?? []).map((m) => [m.role, ...(m.tool_calls ?? []).map((c) => c.function?.name)].join(":")).join(" ");
    return { fixed: sha(JSON.stringify({ system: sys, system2: j.system ?? null, tools: j.tools ?? null })), shape: sha(shape), all: sha(masked(bodyOf(j))), text: masked(bodyOf(j)) };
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
  const why = process.argv.includes("--why") && !all && x.length === y.length ? x.findIndex((r, i) => r.all !== y[i].all) : -1;
  console.log(`rep ${a.rep}: ${x.length} vs ${y.length} requests; system+tools ${fixed ? "identical" : "DIFFERENT"}; shape ${shaped ? "identical" : "differs"}; masked body ${all ? "identical" : "differs"} [${x.map((r) => r.fixed).join(",")}] [${y.map((r) => r.fixed).join(",")}]`);
  if (why >= 0) console.log(`  request ${why + 1} first differs at: ${firstDiff(x[why].text, y[why].text)}`);
}
console.log(`${task}: ${pairs} pairs; system+tools identical in ${pairs - bad}; shape identical in ${shapes}; whole masked body identical in ${same}`);
process.exit(bad ? 1 : 0);
