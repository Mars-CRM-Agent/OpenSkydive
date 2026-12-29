#!/usr/bin/env node
// Compares a desk test run with an earlier run of the same takes, take by take, on verdicts only (never timings or
// credits). Prints one line per take and a JSON summary; exit 0 when every take agrees.
//   node test/desk/compare.js board <run out> <baseline out>   each folder holds score.txt (live-score.js rows)
//        and figures.jsonl (figure-check.js); takes match by page and number ("v14-geometry-2" is "geometry-2")
//   node test/desk/compare.js voice <run out> <baseline result.json>   the run holds <take>/result.json; the
//        baseline may hold several reps of a take: a take agrees with its majority, and either verdict agrees with
//        a baseline that split evenly or nearly (at most 3 of 5 one way)
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const take = (id) => id.replace(/^((blaze|r|w|dark|final|v[0-9]+)-)+/, "");
const json = (f) => JSON.parse(readFileSync(f, "utf8").replace(/^\uFEFF/, ""));

/** live-score rows (the JSON array in score.txt) and figure-check rows, by take. */
export function boardRows(dir) {
  const text = readFileSync(join(dir, "score.txt"), "utf8").replace(/^\uFEFF/, "");
  const rows = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
  const figs = existsSync(join(dir, "figures.jsonl")) ? readFileSync(join(dir, "figures.jsonl"), "utf8").split("\n").filter((l) => l.trim().startsWith("{")).map((l) => JSON.parse(l)) : [];
  const out = new Map();
  for (const r of rows) {
    const [right, total] = String(r.answers).split("/").map(Number);
    out.set(take(r.id), { answered: r.ok !== false && r.note !== "no answer", answers: r.answers, correct: total ? right === total : null, covered: r.covered ?? 0 });
  }
  for (const f of figs) if (out.has(take(f.take))) out.get(take(f.take)).figures = f.skipped ? null : (f.problems ?? []).length;
  return out;
}

/** One verdict per board take: answered, every answer right, nothing over the print, no figure problem. */
export const boardVerdict = (r) => (!r ? "missing" : !r.answered ? "no answer" : r.correct === false ? "wrong answer" : r.covered ? "covers print" : r.figures ? "figure problem" : "pass");

export function compareBoard(mine, base) {
  const ids = [...new Set([...mine.keys(), ...base.keys()])].sort();
  return ids.map((id) => {
    const a = mine.get(id), b = base.get(id);
    const va = boardVerdict(a), vb = boardVerdict(b);
    return { take: id, run: va, baseline: vb, agree: va === vb, detail: `answers ${a?.answers ?? "-"} vs ${b?.answers ?? "-"}, covered ${a?.covered ?? "-"} vs ${b?.covered ?? "-"}, figure problems ${a?.figures ?? "-"} vs ${b?.figures ?? "-"}` };
  });
}

export function compareVoice(mine, baseRows) {
  const ids = [...new Set([...mine.keys(), ...baseRows.map((r) => r.id)])];
  return ids.map((id) => {
    const reps = baseRows.filter((r) => r.id === id), ok = reps.filter((r) => r.ok).length;
    const m = mine.get(id);
    const run = !m ? "missing" : m.ok ? "pass" : "fail";
    const split = reps.length >= 3 && Math.max(ok, reps.length - ok) <= Math.ceil(reps.length * 0.6);
    const majority = !reps.length ? "missing" : ok * 2 > reps.length ? "pass" : ok * 2 < reps.length ? "fail" : "split";
    const agree = run !== "missing" && (run === majority || split);
    return { take: id, run, baseline: `${majority} (${ok}/${reps.length} ok)`, agree, detail: m ? `heard ${m.heard} done ${m.done} asked ${m.asked}; baseline heard ${reps.filter((r) => r.heard).length}/${reps.length} done ${reps.filter((r) => r.done).length}/${reps.length}` : "no result" };
  });
}

/** The run's voice rows: <take>/result.json first row, by take. */
export function voiceRows(dir) {
  const out = new Map();
  for (const d of readdirSync(dir)) {
    const f = join(dir, d, "result.json");
    if (existsSync(f)) { const row = json(f).rows?.[0]; if (row) out.set(row.id ?? d, row); }
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [kind, run, baseline] = process.argv.slice(2);
  if (!baseline || !["board", "voice"].includes(kind)) { console.error("usage: node test/desk/compare.js board|voice <run out> <baseline>"); process.exit(3); }
  const rows = kind === "board" ? compareBoard(boardRows(run), boardRows(baseline)) : compareVoice(voiceRows(run), json(baseline).rows);
  for (const r of rows) console.log(`${r.agree ? "agree   " : "DIFFER  "} ${r.take.padEnd(12)} run ${r.run.padEnd(15)} baseline ${r.baseline.padEnd(18)} ${r.detail}`);
  const differ = rows.filter((r) => !r.agree).length;
  console.log(JSON.stringify({ kind, takes: rows.length, agree: rows.length - differ, differ, rows }));
  process.exit(differ ? 1 : 0);
}
