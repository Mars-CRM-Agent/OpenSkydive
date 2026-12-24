#!/usr/bin/env node
// Splits the time of voice tasks into the stretches the user waits through (bench/voicelat/README.md), from the
// logs one mac-run.sh / win-run.ps1 take leaves: the service log (openskydive.log) and the app's voice log.
//   node bench/voicelat/split.js <take dir> [more ...] [--json out.json]
// Per delivered take:
//   hang      speech end to the service's "burst stopped" (its gate waits 2 s of silence; gate.js HANG)
//   settle    burst stopped to its text at the app (the server settles the last words)
//   pause     text at the app to the app sending it (the app's own pause, SpeechInput+Pause.swift)
//   intent    sent to the intent verdict (POST /agent/intent; a model call or none)
//   start     verdict to the run's first planning status (or the steer reaching the run)
//   first     run start to its first action (the first planning turn)
//   between   every stretch between two actions (planning turns; the sum and the count)
//   acting    time inside actions
//   answer    the last action to the final event (the answer turn and the check)
//   voice     final event to the first audio of the spoken answer
// Speech end is the service's burst stop minus 2 s, so it is measured on the same clock as everything else.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HANG_S = 2.0;
const args = process.argv.slice(2);
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const dirs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--json");

const t = (s) => Date.parse(s);
function lines(file) { return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []; }

/** Service log events: {at, kind, ...}. */
export function serviceEvents(text) {
  const out = [];
  for (const l of text.split("\n")) {
    const m = /^(\S+Z) \d+ (.*)$/.exec(l);
    if (!m) continue;
    const at = t(m[1]), s = m[2];
    let x;
    if ((x = /^voice: Mars Voice burst (\d+) stopped \((.+)\)$/.exec(s))) out.push({ at, kind: "stop", burst: +x[1], why: x[2] });
    else if ((x = /^voice: Mars Voice burst (\d+) closed after/.exec(s))) out.push({ at, kind: "closed", burst: +x[1] });
    else if ((x = /^agent intent (instruction|ignored) by (\S+) (\d+)ms/.exec(s))) out.push({ at, kind: "intent", instruction: x[1] === "instruction", by: x[2], ms: +x[3] });
    else if ((x = /^agent (\S+) status (\S+)(?: (.*))?$/.exec(s))) out.push({ at, kind: "status", run: x[1], state: x[2], note: x[3] ?? "" });
    else if ((x = /^agent (\S+) tool (started|done|failed) (\S+)$/.exec(s))) out.push({ at, kind: x[2] === "started" ? "tool" : "tooldone", run: x[1], name: x[3] });
    else if ((x = /^agent (\S+) final$/.exec(s))) out.push({ at, kind: "final", run: x[1] });
    else if ((x = /^agent (\S+) turn$/.exec(s))) out.push({ at, kind: "turn", run: x[1] });
    else if ((x = /^tts: run (\S+) first audio (\d+) ms/.exec(s))) out.push({ at, kind: "audio", run: x[1], ms: +x[2] });
  }
  return out;
}

/** App voice log events: utterance (text at the app) and send. macOS writes voice.log; Windows writes crash.log
 *  lines `<local ISO time> [pid] voice: heard "…"` and `voice: sent "…"` (VoiceInput.cs, scripted takes only). */
export function appEvents(text) {
  const out = [];
  for (const l of text.split("\n")) {
    const m = /^(\S+) (utterance|send) /.exec(l);
    if (m) { out.push({ at: t(m[1].replace(/(\d)Z$/, "$1.000Z")), kind: m[2] }); continue; }
    const w = /^(\S+) \[\d+\] voice: (heard|sent) "/.exec(l);
    if (w) out.push({ at: t(w[1]), kind: w[2] === "heard" ? "utterance" : "send" });
  }
  return out;
}

/** The stretches of each delivered take, in seconds. `sev`, `aev`: service and app events. */
export function split(sev, aev) {
  const takes = [];
  const sends = aev.filter((e) => e.kind === "send");
  sends.forEach((send, i) => {
    const next = sends[i + 1]?.at ?? Infinity;
    const stop = sev.filter((e) => e.kind === "stop" && e.why === "trailing silence" && e.at <= send.at + 1000).at(-1);
    const utt = aev.filter((e) => e.kind === "utterance" && e.at <= send.at).at(-1);
    const intent = sev.find((e) => e.kind === "intent" && e.at >= send.at - 50 && e.at < next);
    const row = { sent: new Date(send.at).toISOString() };
    if (stop) { row.hang = HANG_S; row.settle = utt && utt.at >= stop.at ? (utt.at - stop.at) / 1000 : null; }
    row.pause = utt ? (send.at - utt.at) / 1000 : null;
    if (intent) { row.intent = (intent.at - send.at) / 1000; row.by = intent.by; row.instruction = intent.instruction; }
    if (intent?.instruction) {
      const plan = sev.find((e) => e.kind === "status" && e.state === "planning" && e.at >= intent.at);
      if (plan) {
        row.run = plan.run; row.steer = plan.note === "steered";
        row.start = (plan.at - intent.at) / 1000;
        Object.assign(row, actions(sev, plan.run, plan.at, Math.min(next, sev.find((e) => e.kind === "final" && e.run === plan.run && e.at >= plan.at)?.at ?? Infinity)));
      }
    }
    row.total = stop && row.final ? (row.final - (stop.at - HANG_S * 1000)) / 1000 : null;
    if (row.final) row.final = new Date(row.final).toISOString();
    takes.push(row);
  });
  return takes;
}

function actions(sev, run, from, until) {
  const ev = sev.filter((e) => e.run === run && e.at >= from && e.at <= until);
  const tools = [];
  for (const e of ev) {
    if (e.kind === "tool") tools.push({ start: e.at, end: null, name: e.name });
    else if (e.kind === "tooldone") { const o = tools.findLast((x) => x.name === e.name && x.end === null); if (o) o.end = e.at; }
  }
  const out = { actions: tools.length, first: tools.length ? (tools[0].start - from) / 1000 : null };
  let between = 0, acting = 0, gaps = [];
  tools.forEach((x, i) => {
    acting += ((x.end ?? x.start) - x.start) / 1000;
    if (i) { const g = Math.max(0, x.start - (tools[i - 1].end ?? tools[i - 1].start)) / 1000; between += g; gaps.push(+g.toFixed(2)); }
  });
  Object.assign(out, { between: +between.toFixed(2), gaps, acting: +acting.toFixed(2) });
  const fin = sev.find((e) => e.kind === "final" && e.run === run && e.at >= from);
  if (fin && fin.at <= until + 1) {
    const last = tools.at(-1);
    out.answer = ((fin.at - (last ? last.end ?? last.start : from)) / 1000);
    out.final = fin.at;
    const audio = sev.find((e) => e.kind === "audio" && e.run === run && e.at >= fin.at - 200);
    out.voice = audio ? Math.max(0, audio.at - fin.at) / 1000 : null;
  }
  return out;
}

function main() {
  const all = [];
  for (const d of dirs) {
    const sev = serviceEvents(lines(join(d, "openskydive.log")).join("\n"));
    const aev = appEvents([...lines(join(d, "voice.log")), ...lines(join(d, "crash.log"))].join("\n"));
    for (const row of split(sev, aev)) all.push({ take: d.split("/").filter(Boolean).at(-1), ...row });
  }
  const f = (x) => (x === null || x === undefined ? "  -  " : typeof x === "number" ? x.toFixed(2).padStart(6) : String(x));
  const cols = ["hang", "settle", "pause", "intent", "start", "first", "between", "acting", "answer", "voice", "total"];
  console.log(["take".padEnd(18), ...cols.map((c) => c.padStart(6)), " n  by"].join(" "));
  for (const r of all) console.log([r.take.padEnd(18), ...cols.map((c) => f(r[c])), String(r.actions ?? "-").padStart(2), r.by ?? "", r.steer ? "steer" : ""].join(" "));
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(all, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
