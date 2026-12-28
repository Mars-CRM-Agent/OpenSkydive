// One real-app round scored (app-run.js). Each take of the clip is matched to the words the app posted for it (by
// shared character pairs, since speech-to-text changes punctuation and a word or two); then:
//   false_trigger: talk the service judged an instruction; missed: an instruction take never judged one;
//   stale voice: when a new run starts, the voice of an older run that was still playing, and how long it went on
//   (from the app's speech log: speak/audible <run>#<gen>, stop, done; on macOS the unified log's times, in µs).
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const norm = (s) => String(s ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");
const pairs = (s) => { const t = norm(s), p = []; for (let i = 0; i < t.length - 1; i++) p.push(t.slice(i, i + 2)); return p.length ? p : [t]; };
export function similar(a, b) {
  const x = pairs(a), y = pairs(b), left = [...y]; let hit = 0;
  for (const p of x) { const i = left.indexOf(p); if (i >= 0) { hit++; left.splice(i, 1); } }
  return (2 * hit) / (x.length + y.length);
}

function speechEvents(dir, win) {
  const ev = [];
  if (win) {
    const f = join(dir, "speech.log");
    if (existsSync(f)) for (const l of readFileSync(f, "utf8").split("\n")) { const m = /^(\S+) (speak|audible|stop|done)\s?(.*)$/.exec(l); if (m) ev.push({ at: Date.parse(m[1]), kind: m[2], key: m[3] }); }
  } else {
    const f = join(dir, "unified.log");
    if (existsSync(f)) for (const l of readFileSync(f, "utf8").split("\n")) {
      const m = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+).*OpenSkydive: speech (speak|audible|stop|done)\s?(.*)$/.exec(l);
      if (m) ev.push({ at: new Date(m[1].replace(" ", "T").slice(0, 23)).getTime(), kind: m[2], key: m[3] });
    }
  }
  return ev.sort((a, b) => a.at - b.at);
}

export function score({ round, takes, calls, list, dir, t0, win, shots }) {
  // Mid-take probes (PR #228: the bar asks only whether the words so far are an exit) are not verdicts.
  const intents = calls.filter((c) => c.path === "/agent/intent" && c.req?.probe !== true);
  const acts = calls.filter((c) => (c.path === "/agent" || c.path === "/agent/steer") && c.res?.run_id);
  const rows = takes.map((t) => ({ name: t.name, kind: t.kind, text: t.text, heard: [], instruction: false, by: [], ms: [] }));
  for (const c of intents) {
    const text = c.req?.text ?? "";
    let best = -1, s = 0;
    rows.forEach((r, i) => { const v = similar(text, r.text); if (v > s) { s = v; best = i; } });
    if (best < 0 || s < 0.4) { rows.push({ name: "unmatched", kind: "?", text, heard: [text], instruction: !!c.res?.instruction, by: [c.res?.by], ms: [c.ms] }); continue; }
    const r = rows[best];
    r.heard.push(text); r.by.push(c.res?.by); r.ms.push(c.ms); r.instruction ||= !!c.res?.instruction;
    const act = acts.find((a) => a.at >= c.at && a.at - (c.at + c.ms) < 3000);
    if (c.res?.instruction && act) (r.acts ??= []).push({ path: act.path, run: act.res.run_id, steered_running: act.path === "/agent/steer" && act.res.run_id === act.req?.run_id });
  }
  // Stale voice: at each new run's start, was an older run's voice still playing, and for how long after.
  const ev = speechEvents(dir, win), seen = new Set(), stale = [];
  for (const a of acts) {
    const id = a.res.run_id; if (seen.has(id)) continue; seen.add(id);
    const at = a.at + a.ms;
    let playing = null;
    for (const e of ev) { if (e.at > at) break; if (e.kind === "speak" || e.kind === "audible") playing = e.key; else if (e.kind === "stop" || e.kind === "done") playing = null; }
    if (!playing || playing.startsWith(id)) continue;
    const end = ev.find((e) => e.at > at && (e.kind === "stop" || e.kind === "done" || ((e.kind === "speak") && !e.key.startsWith(playing.split("#")[0]))));
    stale.push({ new_run: id.slice(0, 8), old: playing, stopped_after_ms: end ? end.at - at : null, how: end ? `${end.kind} ${end.key}`.trim() : "not seen" });
  }
  const say = rows.filter((r) => r.kind === "say"), dos = rows.filter((r) => r.kind === "do");
  return {
    round, seconds: Math.round((Date.now() - t0) / 1000),
    false_trigger: say.filter((r) => r.instruction).length, missed: dos.filter((r) => !r.instruction).length,
    talk_steered_a_run: say.filter((r) => r.acts?.some((x) => x.steered_running)).length,
    unmatched: rows.filter((r) => r.name === "unmatched").length,
    stale_voice: stale, runs: list.map((x) => ({ run: x.run_id.slice(0, 8), instruction: x.instruction, state: x.result?.state ?? "running", ok: x.result?.ok })),
    shots: shots.map(([run, at]) => ({ run: run.slice(0, 8), after_s: Math.round((at - t0) / 100) / 10 })),
    takes: rows,
  };
}
