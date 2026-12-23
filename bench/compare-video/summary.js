#!/usr/bin/env node
// Public summary of the recorded comparison (OpenSkydive / Skydive / Freefall, ten scenarios), for
// bench/site-everyday.js.
//
//   node bench/compare-video/summary.js --base <dir> --round <n>=<dir>[,<dir>...]... --out <summary.json>
//
// --base is the first round's results dir: Skydive's and Freefall's takes come from it. Each --round
// is one OpenSkydive round (the last one is the current result; earlier ones give the history). The
// kept take of a scenario and tool is the newest row that is not discarded (lib/results.js latest).
// A round given several dirs was recorded once per dir: its kept take is the median of them
// (lib/results.js medianOfReps), and the take lists every repetition.
// Discarded takes are listed with a reason category, never the free-text note, which can name what
// was on the screen. No path, host or account name leaves this file: takes are named by
// <scenario>-<tool>.
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { latest, medianOfReps, readRows } from "./lib/results.js";
import { SCENARIOS } from "./scenarios/index.js";
import { run } from "./lib/sh.js";

const TOOLS = ["osd", "skydive", "freefall"];
// Reason categories for discarded takes, first match wins.
const WHY = [
  ["voice", /voice phrase|dictated|voice key/i],
  ["privacy", /privacy|personal|private/i],
  ["usage_pause", /usage/i],
  ["screen_locked", /screen locked/i],
  ["setup", /safety checker|fixture|consent|first-run|old fixture|configured/i],
  ["input", /typ|Return|keys went|transcription|text replacement|prompt/i],
  ["stray_window", /window|panel|dialog|in frame|in the region|Chrome|bar open/i],
];
const why = (s) => WHY.find(([, re]) => re.test(s ?? ""))?.[0] ?? "harness";

const scrub = (s) => (s == null ? null : String(s).replace(/\/Users\/[^\s,;]*/g, "<path>").slice(0, 200));

function take(r, round = null) {
  return {
    scenario: r.scenario, tool: r.tool, pass: !!r.pass, ms: r.ms ?? null, readback_ms: r.readback_ms ?? null,
    readback_ms_max: r.readback_ms_max ?? null, timeout_s: r.timeout_s ?? null, version: r.version ?? null,
    model: r.model ?? null, speech_ms: r.speech_ms ?? null, started_at: r.started_at ?? null,
    detail: r.pass ? null : scrub(r.detail),
    // What the readback saw, pass or fail; the input route (typed, or spoken to Skydive); how Freefall's
    // confirmations were handled in this take (none: its default, unattended).
    readback: scrub(r.detail), input_route: r.input_route ?? "typed",
    confirm_policy: r.tool === "freefall" ? r.confirm_policy ?? "confirmations on (Freefall's default); nobody confirmed" : null,
    confirms: r.confirms?.length ?? null,
    // Freefall with confirmations off: the steps that would have waited for a person (freefall-verdicts.js).
    would_confirm: r.would_confirm?.map(({ at_s, what }) => ({ at_s, what: scrub(what) })) ?? null,
    round,
    reps: r.reps ?? null,
    take: `${r.scenario}-${r.tool}`,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const all = (n) => args.flatMap((a, i) => (args[i - 1] === n ? [a] : []));
  const base = all("--base")[0], out = all("--out")[0];
  const rounds = all("--round").map((s) => { const [n, dir] = s.split("="); return { n: Number(n), dirs: dir.split(",") }; }).sort((a, b) => a.n - b.n);
  if (!base || !out || !rounds.length) { console.error("usage: summary.js --base <dir> --round <n>=<dir>... --out <summary.json>"); return 2; }
  const ids = SCENARIOS.map((s) => s.id);
  const baseRows = readRows(base), keptBase = latest(baseRows);
  // The kept takes of a round: the newest of its one dir, or the median of its repetitions.
  const keptOf = ({ n, dirs }) => (n === 1 ? latest(baseRows) : dirs.length === 1 ? latest(readRows(dirs[0])) : medianOfReps(dirs.map((d) => latest(readRows(d)))));
  const history = rounds.map((rd) => {
    const { n } = rd, kept = keptOf(rd);
    const rows = ids.map((id) => kept[id]?.osd).filter(Boolean);
    return { round: n, versions: [...new Set(rows.map((r) => r.version))], models: [...new Set(rows.map((r) => r.model))],
      passes: rows.filter((r) => r.pass).length, takes: rows.length, reps: rd.dirs.length,
      results: Object.fromEntries(rows.map((r) => [r.scenario, { pass: !!r.pass, ms: r.ms, ...(r.reps && { reps: r.reps }) }])) };
  });
  const cur = rounds.at(-1), curRows = cur.n === 1 ? baseRows : cur.dirs.flatMap((d) => readRows(d));
  // OpenSkydive's take of a scenario is the current round's; a scenario the current round has not recorded yet keeps
  // its newest earlier take, with that round's number.
  const kept = rounds.map((rd) => ({ n: rd.n, rows: keptOf(rd) }));
  const osdTake = (id) => { for (const k of [...kept].reverse()) if (k.rows[id]?.osd) return take(k.rows[id].osd, k.n); return null; };
  const results = ids.flatMap((id) => TOOLS.map((t) => (t === "osd" ? osdTake(id) : keptBase[id]?.[t] ? take(keptBase[id][t]) : null)).filter(Boolean));
  const discarded = [...baseRows.filter((r) => r.tool !== "osd" || cur.n === 1), ...(cur.n === 1 ? [] : curRows)]
    .filter((r) => r.discarded && ids.includes(r.scenario))
    .map((r) => ({ scenario: r.scenario, tool: r.tool, category: why(r.discarded), recorded: !!r.file }));
  const tools = Object.fromEntries(TOOLS.map((t) => {
    const r = results.find((x) => x.tool === t);
    return [t, { version: r?.version, model: r?.model, recorded: [...new Set(results.filter((x) => x.tool === t).map((x) => x.started_at?.slice(0, 10)))] }];
  }));
  const instructions = Object.fromEntries(SCENARIOS.map((s) => [s.id, s.instruction]));
  const sw = (k) => run("sw_vers", [k]).catch(() => null);
  const environment = { macos: await sw("-productVersion"), macos_build: await sw("-buildVersion"), chip: cpus()[0]?.model ?? null,
    memory_gb: Math.round(totalmem() / 2 ** 30), node: process.version };
  const scripts_commit = await run("git", ["rev-parse", "HEAD"]).catch(() => null);
  const sum = { round: cur.n, date: results.map((r) => r.started_at).sort().at(-1)?.slice(0, 10), scenarios: ids, instructions,
    tools, environment, scripts_commit, history, results, discarded };
  writeFileSync(out, JSON.stringify(sum, null, 1) + "\n");
  console.log(`wrote ${out}: round ${cur.n}, ${results.length} takes, ${discarded.length} discarded`);
  for (const t of TOOLS) console.log(`  ${t}: ${results.filter((r) => r.tool === t && r.pass).length}/${ids.length}`);
  return 0;
}

main().then((c) => process.exit(c), (e) => { console.error(e.stack || e.message); process.exit(1); });
