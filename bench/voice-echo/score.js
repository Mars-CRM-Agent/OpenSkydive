// Scores a bench run (run.js) from the proxy's log: per trial, what the app heard (intent checks), what the service
// said about it and what the app sent as a task. Prints a table per set and writes score.json beside the log.
//   node bench/voice-echo/score.js <run dir> [<run dir> ...]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const bare = (s) => String(s ?? "").toLowerCase().normalize("NFKC").replace(/[\p{P}\p{S}\s]+/gu, "");
const unitsOf = (s) => bare(s).match(/[\u3400-\u9fff]|[a-z0-9]+/g) ?? [];

/** Character error rate of `heard` against `truth` (CJK characters and Latin words as units). */
export function cer(truth, heard) {
  const a = unitsOf(truth), b = unitsOf(heard);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return a.length ? d[a.length][b.length] / a.length : 0;
}

/** Most of the user's words are in `text` (a reply or command that reached the agent). */
const carries = (text, user) => { const u = unitsOf(user), t = new Set(unitsOf(text)); return u.length > 0 && u.filter((x) => t.has(x)).length / u.length >= 0.6; };

export function score(dir) {
  const events = readFileSync(join(dir, "proxy.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const speech = (() => { try { return readFileSync(join(dir, "speech.log"), "utf8").split("\n"); } catch { return []; } })();
  const stops = speech.filter((l) => / stop barge-in /.test(l)).map((l) => Date.parse(l.split(" ")[0].replace(/(\.\d{3})\d+/, "$1")));
  const trials = [];
  let cur = null;
  for (const e of events) {
    if (e.kind === "mark") { cur = e.trial ? { ...e, start: e.at, intents: [], submits: [], says: [] } : null; if (cur) trials.push(cur); continue; }
    if (!cur) continue;
    if (e.kind === "intent") cur.intents.push(e);
    if (e.kind === "submit") cur.submits.push(e);
    if (e.kind === "say") cur.says.push(e);
  }
  for (let i = 0; i < trials.length; i++) trials[i].end = trials[i + 1]?.start ?? Infinity;
  const rows = trials.map((t) => {
    const userSent = t.user ? t.submits.filter((s) => carries(s.text, t.user)) : [];
    const echoSent = t.submits.filter((s) => !t.user || !carries(s.text, t.user));
    const heard = t.intents.map((i) => i.text);
    const r = { id: t.trial, set: t.set, volume: t.volume, line: t.line, user: t.user, heard, verdicts: t.intents.map((i) => ({ text: i.text, quiet_ms: i.quiet_ms, by: i.verdict?.by, instruction: i.verdict?.instruction })), sent: t.submits.map((s) => s.text), echoSent: echoSent.length, userSent: userSent.length > 0 };
    if (t.set === "barge") r.stopped = stops.some((s) => s >= t.start && s < t.end);
    if (t.set === "asr") r.cer = cer(t.user, heard.join(" "));
    return r;
  });
  const sum = {};
  for (const r of rows) {
    const k = r.set === "results" ? `results@${r.volume}` : r.set;
    const s = (sum[k] ??= { trials: 0, echoTasks: 0, echoTakes: 0, userSent: 0, stopped: 0, cer: [] });
    s.trials++;
    s.echoTasks += r.echoSent;
    s.echoTakes += r.heard.filter((h) => !r.user || !carries(h, r.user)).length;
    if (r.userSent) s.userSent++;
    if (r.stopped) s.stopped++;
    if (r.cer !== undefined) s.cer.push(r.cer);
  }
  for (const s of Object.values(sum)) { s.cer = s.cer.length ? +(s.cer.reduce((a, b) => a + b, 0) / s.cer.length).toFixed(3) : null; }
  writeFileSync(join(dir, "score.json"), JSON.stringify({ summary: sum, rows }, null, 2));
  return sum;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  for (const dir of process.argv.slice(2)) {
    console.log(dir);
    console.table(score(dir));
  }
}
