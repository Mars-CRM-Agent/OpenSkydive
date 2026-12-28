// Scores a bench run (run.js) from the proxy's log: per trial, what the app heard (intent checks), what the service
// said about it and what the app sent as a task. Prints a table per set and writes score.json beside the log.
//   node bench/voice-echo/score.js <run dir> [<run dir> ...]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Words stay apart (spaces kept) so "send it" is two units; CJK characters are one unit each.
const unitsOf = (s) => String(s ?? "").toLowerCase().normalize("NFKC").match(/[\u3400-\u9fff]|[a-z0-9]+/g) ?? [];
const joined = (s) => unitsOf(s).join(" ");

/** Character error rate of `heard` against `truth` (CJK characters and Latin words as units). */
export function cer(truth, heard) {
  const a = unitsOf(truth), b = unitsOf(heard);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return a.length ? d[a.length][b.length] / a.length : 0;
}

/** Units from neither the user nor the line that make a take "room": ASR slips add 1-3 (北望路 for 备忘录). */
export const MIXED_UNITS = 6;

const share = (a, b) => { const x = unitsOf(a), y = new Set(unitsOf(b)); return x.length ? x.filter((u) => y.has(u)).length / x.length : 0; };

/**
 * Whose words a take or task holds in trial `t`: the user's (most of the user's words, or a take made of them),
 * the computer's voice coming back ("echo": most of its words from the line), or someone else in the room ("room",
 * left out of every count: the bench runs in a studio where people talk). A take holding the user's words plus
 * MIXED_UNITS or more units from neither the user nor any line the voice said in the run (`lines`) is "room" too:
 * someone spoke just before the user.
 */
export function whose(text, t, lines = []) {
  const n = unitsOf(text).length, u = unitsOf(t.user).length;
  const known = new Set([t.user, t.line, ...lines].flatMap(unitsOf));
  if (unitsOf(text).filter((x) => !known.has(x)).length >= MIXED_UNITS) return "room";
  if (t.user && (joined(text).includes(joined(t.user)) || (share(t.user, text) >= 0.5 && n <= 2 * u + 3) || share(text, t.user) >= 0.6)) return "user";
  if (t.line && share(text, t.line) >= 0.6) return "echo";
  return "room";
}

/** Scores a run from its proxy log; with `saved`, re-sums the rows of an earlier score.json (after scrub). */
export function score(dir, { saved = false } = {}) {
  const rows = saved ? JSON.parse(readFileSync(join(dir, "score.json"), "utf8")).rows : scoreRows(dir);
  const sum = summarize(dir, rows);
  writeFileSync(join(dir, "score.json"), JSON.stringify({ summary: sum, rows }, null, 2));
  return sum;
}

function scoreRows(dir) {
  const events = readFileSync(join(dir, "proxy.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const speech = (() => { try { return readFileSync(join(dir, "speech.log"), "utf8").split("\n"); } catch { return []; } })();
  const stops = speech.filter((l) => / stop barge-in /.test(l)).map((l) => Date.parse(l.split(" ")[0].replace(/(\.\d{3})\d+/, "$1")));
  const lines = events.filter((e) => e.kind === "mark" && e.line).map((e) => e.line);
  const trials = [];
  let cur = null;
  for (const e of events) {
    if (e.kind === "mark") { cur = e.trial ? { ...e, start: e.at, takes: [], tasks: [] } : null; if (cur) trials.push(cur); continue; }
    if (!cur || (e.kind !== "intent" && e.kind !== "submit")) continue;
    // A take finishes after the speaker's pause, so it can arrive early in the next trial: it belongs to the
    // previous one when it is someone's words there and nobody's here.
    const prev = trials.at(-2);
    const owner = prev && e.at - cur.start < 6000 && whose(e.text, cur, lines) === "room" && whose(e.text, prev, lines) !== "room" ? prev : cur;
    (e.kind === "intent" ? owner.takes : owner.tasks).push({ ...e, whose: whose(e.text, owner, lines) });
  }
  for (let i = 0; i < trials.length; i++) trials[i].end = trials[i + 1]?.start ?? Infinity;
  const rows = trials.map((t) => {
    const r = {
      id: t.trial, set: t.set, volume: t.volume, line: t.line, user: t.user,
      takes: t.takes.map((x) => ({ text: x.text, whose: x.whose, quiet_ms: x.quiet_ms, by: x.verdict?.by, instruction: x.verdict?.instruction })),
      tasks: t.tasks.map((x) => ({ text: x.text, whose: x.whose })),
    };
    if (t.set === "barge") r.stopped = stops.some((s) => s >= t.start && s < t.end);
    // Probe calls (the exit-command check on a running take) repeat words a later take sends: leave them out of CER.
    if (t.set === "asr") r.cer = cer(t.user, t.takes.filter((x) => x.whose === "user" && x.verdict?.by !== "probe").map((x) => x.text).join(" ") || "");
    return r;
  });
  return rows;
}

function summarize(dir, rows) {
  // Trials where people in the room were heard (voided.json, written by scrub) are left out and only counted.
  const voided = new Set(existsSync(join(dir, "voided.json")) ? JSON.parse(readFileSync(join(dir, "voided.json"), "utf8")) : []);
  const sum = {};
  for (const r of rows) {
    const k = r.set === "results" ? `results@${r.volume}` : r.set;
    const s = (sum[k] ??= { trials: 0, voided: 0, echoTakes: 0, echoTasks: 0, userHeard: 0, userSent: 0, userAsEcho: 0, stopped: 0, roomTakes: 0, cer: [] });
    if (voided.has(r.id)) { s.voided++; continue; }
    s.trials++;
    s.echoTakes += r.takes.filter((x) => x.whose === "echo").length;
    s.echoTasks += r.tasks.filter((x) => x.whose === "echo").length;
    s.roomTakes += r.takes.filter((x) => x.whose === "room").length;
    if (r.takes.some((x) => x.whose === "user")) s.userHeard++;
    if (r.tasks.some((x) => x.whose === "user")) s.userSent++;
    if (r.takes.some((x) => x.whose === "user" && x.by === "echo")) s.userAsEcho++;
    if (r.stopped) s.stopped++;
    if (r.cer !== undefined) s.cer.push(r.cer);
  }
  for (const s of Object.values(sum)) s.cer = s.cer.length ? +(s.cer.reduce((a, b) => a + b, 0) / s.cer.length).toFixed(3) : null;
  return sum;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const saved = process.argv.includes("--saved");
  for (const dir of process.argv.slice(2).filter((a) => a !== "--saved")) {
    console.log(dir);
    console.table(score(dir, { saved }));
  }
}
