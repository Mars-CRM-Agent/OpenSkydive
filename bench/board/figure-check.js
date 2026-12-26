#!/usr/bin/env node
// The figure check (src/point/figure-check.js) on live screen-board takes, for the test report: each take's final
// board as drawn (the service's mark events) against the planner's items of the same calls. Prints one JSON row per
// take: {take, calls, problems: [{rule, item, detail}]}, and exits 1 when any take has a problem.
//   node bench/board/figure-check.js <session out dir> [take...]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runOf } from "./run-of.js";
import { checkFigures } from "../../src/point/figure-check.js";

const [dir, ...only] = process.argv.slice(2);
let bad = 0;
for (const take of readdirSync(dir).filter((d) => existsSync(join(dir, d, "events.txt")) && (!only.length || only.includes(d))).sort()) {
  const launch = Number(readFileSync(join(dir, take, "launch.ms"), "utf8").replace(/^\uFEFF/, "").trim());
  const run = runOf(readFileSync(join(dir, take, "events.txt"), "utf8"), launch);
  if (!run) continue;
  const calls = run.events.filter((e) => e.type === "tool" && e.name === "mark_screen" && e.state === "started" && Array.isArray(e.args?.items));
  const marks = run.events.filter((e) => e.type === "mark" && e.board);
  if (!calls.length || calls.length !== marks.length) { console.log(JSON.stringify({ take, skipped: `${calls.length} calls, ${marks.length} boards` })); continue; }
  // The calls whose boards are on the screen at the end: from the last one that wiped first.
  const from = Math.max(0, marks.findLastIndex((m) => m.clear));
  const problems = calls.slice(from).flatMap((c, k) => checkFigures(c.args.items, marks[from + k].board).map((p) => ({ call: from + k + 1, ...p })));
  if (problems.length) bad++;
  console.log(JSON.stringify({ take, calls: calls.length, problems }));
}
process.exit(bad ? 1 : 0);
