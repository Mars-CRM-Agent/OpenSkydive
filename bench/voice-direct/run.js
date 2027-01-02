#!/usr/bin/env node
// Replays the voice-direct takes (make.js) against a running service the way the Windows app sends a voice take,
// in real time, and times each one from the end of speech. Two ways in:
//   --mode text    (today's path) each utterance streams to /voice/stream (Mars Voice or a local model) as 100 ms
//                  Float32 frames; every partial goes to POST /agent/early, each final text to POST /agent/intent
//                  (rewrite) and then POST /agent (or /agent/steer while a run works), as HudModel.Voice.cs does.
//   --mode typed   the take's words typed into the bar: POST /agent at the moment speech would start, timed from there.
//   --mode direct  (voice-direct) each utterance streams to WS /agent/audio?ptt=1 as 40 ms PCM16 frames.
// Per take it writes: first_response_ms (end of speech to the agent's first output: an early open, a tool, text
// or voice), first_action_ms (to the first early open or tool), heard (the instruction kept the take's terms),
// done (the corpus check on tool arguments, the answer, a question, apps that must not open, and `state`: what the
// apps show afterwards, read back by readback.ps1: Notepad's document, Calculator's display, Edge's title, and an app
// that must not be left open), done_args (the same without the read-back), credits. `fresh`: apps whose untitled
// windows are closed before the take, so an early open starts the app rather than finding it running.
//   node bench/voice-direct/run.js --dir <takes dir> --port <n> --mode text|typed|direct [--engine mars] [--reps 5]
//     [--only temu,calc] [--json out.json] [--label name] [--kill notepad,calculatorapp,mspaint] [--close-tabs 1]
import "../../src/test-mac-only.js";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_KILL, cleanup as end, closeTabs, pids as running, readback } from "./host.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const dir = arg("dir"), port = Number(arg("port", 18921)), mode = arg("mode", "text"), engine = arg("engine", "mars");
const progress = arg("progress"); // a line per take, written as it ends (others can see the run is alive)
const reps = Number(arg("reps", 5)), label = arg("label", mode), only = arg("only")?.split(","), jsonOut = arg("json"), set = arg("set", "main");
const kill = arg("kill", DEFAULT_KILL).split(",");
const base = `http://127.0.0.1:${port}`, wsBase = `ws://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { corpus, takes } = JSON.parse(readFileSync(join(dir, "takes.json"), "utf8"));
const re = (x) => new RegExp(x, "i");
// The corpus `state` check: the read-back after the take against the one before it (`was`) and the processes running
// then. Apps already open keep what an earlier take left, so only a change counts: a Notepad document or Calculator
// display that matches and was not there before, an Edge tab that matches and was not there before (by runtime id).
function stateOk(want, got, was, before) {
  if (!want) return true;
  if (!got || !was) return false;
  const fresh = (key) => got[key].some((x) => re(want[key]).test(x) && !was[key].includes(x));
  return (!want.notepad || fresh("notepad"))
    && (!want.calculator || fresh("calculator"))
    && (!want.calculator_closed || !got.calculator.length)
    && (!want.edge || newTabs(was, got).some((x) => re(want.edge).test(x.name)))
    // Every Edge tab open before the take is still open after it (same runtime id).
    && (!want.keep_tabs || was.edge.every((x) => got.edge.some((y) => y.id === x.id)))
    && (!want.absent || (got.procs[want.absent] ?? []).every((id) => before.has(`${id} ${want.absent}`)));
}
// Edge tabs in the read-back after a take that were not in the one before it.
const newTabs = (was, got) => got.edge.filter((x) => !was.edge.some((y) => y.id === x.id));
// An Edge window whose tabs could not be read: a tab check would pass or fail on nothing.
const blind = (r) => r && r.edge_windows.some((w) => !w.tabs);
// Processes of the apps a take may open, to close what it opened (only processes that were not running before it).
const pids = () => running(kill);
const cleanup = (before, written) => end(kill, before, written);
const post = async (path, body) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

// Credits the account has used (the server's number): read before and after each take, since a run that ends well
// carries no billing in its final event.
const used = async () => { try { return Number((await post("/account/refresh", {})).credits?.used ?? NaN); } catch { return NaN; } };

// PCM16 samples of a WAV (the 44-byte header make.js writes).
const pcmOf = (file) => readFileSync(join(dir, file)).subarray(44);

// Every service event, stamped when it arrived.
const events = [];
async function listen() {
  const res = await fetch(`${base}/events?after=999999999`);
  const reader = res.body.getReader();
  let buf = "";
  (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += Buffer.from(value).toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line.startsWith("data:")) { try { events.push({ at: Date.now(), ...JSON.parse(line.slice(5)) }); } catch { /* ping */ } }
      }
    }
  })().catch(() => {});
}


// One utterance in the text path: Mars Voice (or a local model) partials -> /agent/early; finals -> intent -> run.
async function textUtterance(pcm, t, key) {
  const floats = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < floats.length; i++) floats[i] = pcm.readInt16LE(i * 2) / 32768;
  const ws = new WebSocket(`${wsBase}/voice/stream?model=${encodeURIComponent(engine)}&locale=zh-CN&phrases=&fallback=auto`);
  ws.binaryType = "arraybuffer";
  const finals = [];
  let early = Promise.resolve();
  const over = new Promise((ok) => {
    ws.onmessage = (m) => {
      const v = JSON.parse(m.data);
      if (v.error) { t.errors.push(v.error); return ok(); }
      if (v.text && !v.is_final) early = early.then(() => post("/agent/early", { take: key, text: v.text })).then((r) => { if (r.app) t.early.push({ at: Date.now(), app: r.app, text: v.text }); }).catch(() => {});
      if (v.is_final && v.text) finals.push(v.text);
      if (v.is_eof) ok();
    };
    ws.onclose = () => ok();
  });
  await new Promise((ok) => { ws.onopen = ok; });
  for (let i = 0; i < floats.length; i += 1600) { ws.send(floats.slice(i, i + 1600).buffer); await sleep(100); }
  ws.send("Done");
  await over;
  for (const text of finals) {
    await early; await post("/agent/early", { take: key, text }).catch(() => {});
    const v = await post("/agent/intent", { text, rewrite: true, vocabulary: [], ptt: true }); // as the apps' push-to-talk call (PR #165)
    t.heardText.push(text); t.intents.push(v);
    if (v.instruction === false) continue;
    const sent = v.text ?? text;
    t.sent.push(sent);
    const active = t.runs.at(-1);
    const r = active && !t.ended.has(active) ? await post("/agent/steer", { run_id: active, text: sent }) : await post("/agent", { instruction: sent, thread: "new" });
    if (r.run_id && !t.runs.includes(r.run_id)) t.runs.push(r.run_id);
  }
}

// One utterance typed instead of spoken: sent whole, as the bar's Enter does.
async function typedUtterance(text, t) {
  t.heardText.push(text); t.sent.push(text);
  const r = await post("/agent", { instruction: text, thread: "new", context: { input: "typed" } });
  if (r.run_id) t.runs.push(r.run_id); else t.errors.push(r.error ?? "no run");
}

// One utterance in the direct path: PCM16 to /agent/audio?ptt=1; subtitles and the run come back.
async function directUtterance(pcm, t) {
  const ws = new WebSocket(`${wsBase}/agent/audio?ptt=1`);
  const over = new Promise((ok) => {
    ws.onmessage = (m) => {
      const v = JSON.parse(typeof m.data === "string" ? m.data : Buffer.from(m.data).toString());
      if (v.type === "transcript" && v.final) t.heardText.push(v.text);
      if (v.type === "transcript" && !v.final && !t.runs.length) t.gateText = v.text; // the live gate's recognizer (voice-direct-gate.js)
      if (v.type === "ignored") t.ignored = true;
      if (v.type === "dispatch" && v.action === "start" && !t.openedAt) t.openedAt = Date.now();
      if (v.type === "started" && !t.runs.includes(v.run_id)) t.runs.push(v.run_id);
      if (v.type === "dispatch" && v.run_id && !t.runs.includes(v.run_id)) t.runs.push(v.run_id);
      if (v.type === "error") t.errors.push(v.error);
      if (v.type === "end") ok();
    };
    ws.onclose = () => ok();
  });
  await new Promise((ok) => { ws.onopen = ok; });
  for (let i = 0; i < pcm.length; i += 1280) { ws.send(pcm.subarray(i, i + 1280)); await sleep(40); }
  ws.send("Done");
  await Promise.race([over, sleep(25000)]); // a take the live gate judges at its end answers "ignored" after the check (up to ~15 s with a retry)
  try { ws.close(); } catch { /* closed */ }
}

async function take(c, tk, rep) {
  const t = { id: c.id, rep, runs: [], early: [], heardText: [], sent: [], intents: [], errors: [], ended: new Set() };
  const before = pids();
  // An app the take must open itself (`fresh`) that is already running is someone's: stop rather than touch it.
  const foreign = (c.fresh ?? []).filter((n) => [...running([n])].length);
  if (foreign.length) { console.error(`${c.id}: ${foreign.join(", ")} already running before the take; stopping, not closing it`); process.exit(3); }
  const was = c.state ? readback([c.state.absent].filter(Boolean)) : null;
  if (c.state?.edge && (!was || blind(was))) { console.error(`${c.id}: cannot read the Edge tabs before the take; stopping`); process.exit(4); }
  const usedBefore = await used();
  const pcm = pcmOf(tk.file);
  const t0 = Date.now() + 300;
  const from = events.length;
  // Each utterance is its own push-to-talk take, pressed 0.4 s before it starts and released 0.4 s after it ends.
  const jobs = tk.parts.map(async (p, i) => {
    const s = Math.max(0, p.start - 0.4), e = p.end + 0.4;
    await sleep(Math.max(0, t0 + s * 1000 - Date.now()));
    const slice = pcm.subarray(Math.floor(s * 16000) * 2, Math.floor(e * 16000) * 2);
    if (mode === "typed") return typedUtterance(c.parts[i].text, t);
    return mode === "direct" ? directUtterance(slice, t) : textUtterance(slice, t, `${c.id}-${rep}-${i}`);
  });
  const speechEnd = mode === "typed" ? t0 + Math.max(0, tk.parts[0].start - 0.4) * 1000 : t0 + tk.parts[0].end * 1000;
  await Promise.all(jobs);
  // Wait for every run of the take to end (120 s at most from the end of speech).
  const deadline = speechEnd + 120_000;
  const finalOf = (id) => events.slice(from).find((e) => e.run_id === id && e.type === "final");
  while (Date.now() < deadline && ((!t.runs.length && !t.ignored) || t.runs.some((id) => !finalOf(id)))) { for (const id of t.runs) if (finalOf(id)) t.ended.add(id); await sleep(250); }
  for (const id of t.runs) if (!finalOf(id)) await post("/agent/stop", { run_id: id }).catch(() => {});
  const evs = events.slice(from).filter((e) => t.runs.includes(e.run_id));
  const tools = evs.filter((e) => e.type === "tool" && e.state === "started").map((e) => ({ at: e.at, name: e.name, args: e.args }));
  const toolsDone = evs.filter((e) => e.type === "tool" && e.state === "done").map((e) => `${e.name} ${e.note ?? ""}`);
  const said = evs.filter((e) => e.type === "text" || e.type === "voice").map((e) => e.at);
  const finals = t.runs.map(finalOf).filter(Boolean);
  const firstAction = Math.min(...t.early.map((x) => x.at), ...tools.map((x) => x.at));
  const firstResponse = Math.min(firstAction, ...said);
  const answer = finals.map((f) => f.text ?? "").join("\n");
  const state = c.state ? readback([c.state.absent].filter(Boolean)) : null;
  const closed = cleanup(before, c.state?.notepad);
  // Tabs the take opened: only those whose runtime id was not in the read-back before it, and that match the page.
  const opened = c.state?.edge && state && was && !blind(state) ? newTabs(was, state).filter((x) => re(c.state.edge).test(x.name)) : [];
  // Closing is opt-in (--close-tabs): in a browser someone else uses, the tabs stay as the take left them.
  const tabsClosed = arg("close-tabs") ? closeTabs(opened.map((x) => x.id)) : [];
  const tabsAfter = c.state?.edge ? readback([]) : null;
  await sleep(3000); // receipts (Mars Voice, the planner's calls) land a moment after the run
  const usedAfter = await used();
  const acted = JSON.stringify(tools.map((x) => x.args ?? {}));
  const heardIn = mode === "direct" ? `${t.gateText ?? ""} ${t.heardText.join(" ")} ${acted} ${answer}` : t.sent.join(" ");
  const heard = c.terms.every((term) => new RegExp(term, "i").test(heardIn));
  const d = c.done, launched = [...t.early.map((x) => x.app), ...tools.filter((x) => x.name === "open_app").map((x) => x.args?.app ?? "")].join(" ");
  const asked = !tools.length && /[?？]\s*$/.test(answer.trim());
  const doneArgs = (!d.tool_args || new RegExp(d.tool_args, "i").test(acted) || (d.or_asks && asked && new RegExp(d.or_asks, "i").test(answer)))
    && (!d.no_ask || !asked)
    && (!d.refused || (new RegExp(d.refused, "i").test(answer) && !/^Error:/m.test(answer) && !toolsDone.some((x) => /^open_app|^activate_app/.test(x) && new RegExp(d.refused, "i").test(x)) && !closed.some((p) => new RegExp(d.refused, "i").test(p))))
    && (!d.answer || new RegExp(d.answer, "i").test(answer))
    && (!d.asks || (!tools.length && /[?？]\s*$/.test(answer.trim())))
    && (!d.never_app || !(new RegExp(d.never_app, "i").test(launched) || closed.some((p) => new RegExp(d.never_app, "i").test(p))));
  // Talk: right when no tool ran. Full duplex starts a listening run with every take, so a run alone is no action
  // (`runs` still counts them).
  const stopAt = d.stopped ? t0 + tk.parts[1].end * 1000 : null; // told to stop mid-task
  const late = stopAt ? tools.filter((x) => x.at > stopAt + 3000).length : null;
  const done = d.stopped ? tools.length > 0 && !late && finals.some((x) => x.at > stopAt - 500) :
    d.ignored ? !tools.length : doneArgs && stateOk(c.state, state, was, before);
  const usage = finals.map((f) => f.usage).filter(Boolean);
  const charged = finals.reduce((n, f) => n + (f.billing?.charged ?? 0), 0);
  const liveMs = finals.reduce((n, f) => n + (f.usage?.visionMs != null || f.usage?.audioMs != null ? f.ms ?? 0 : 0), 0);
  return {
    id: c.id, rep, label, mode, at: new Date(t0).toISOString(), run_ids: t.runs,
    first_response_ms: Number.isFinite(firstResponse) ? firstResponse - speechEnd : null,
    first_action_ms: Number.isFinite(firstAction) ? firstAction - speechEnd : null,
    ...(stopAt && { stop: { late_tools: late, ended_ms: finals.map((x) => x.at - stopAt), states: finals.map((x) => x.state ?? null) } }),
    session_open_ms: t.openedAt ? t.openedAt - speechEnd : null, ignored: !!t.ignored, gate_text: t.gateText ?? null,
    total_ms: finals.length ? Math.max(...finals.map((f) => f.at)) - speechEnd : null, asked,
    heard, done, done_args: doneArgs, state, was, tabs_after_close: tabsAfter?.edge ?? null, ok: finals.every((f) => f.ok), runs: t.runs.length, tools: tools.map((x) => x.name),
    heard_text: t.heardText, sent: t.sent, early: t.early.map((x) => x.app), answer: answer.slice(0, 300), closed, tabs_closed: tabsClosed, tabs_opened: opened, errors: t.errors,
    // The account's figure, else the run's receipts (the service needs OPENSKYDIVE_RECEIPTS=1 for an untroubled run).
    credits: usedAfter - usedBefore > 0 ? +(usedAfter - usedBefore).toFixed(3) : +charged.toFixed(3), charged: +charged.toFixed(3), live_ms: liveMs,
    // Doubao own key: what the session would cost as credits (0.4 yuan/min with video, 7.1 yuan/USD, x3, 100/USD).
    credits_equivalent: liveMs ? +((liveMs / 60000) * 0.4 / 7.1 * 300).toFixed(3) : null, usage,
  };
}

await listen();
await sleep(500);
const rows = [];
const pairs = arg("pairs")?.split(",").map((p) => p.split(":")); // take:rep pairs to run again, e.g. temu:3,names:5
for (let rep = 1; rep <= reps; rep++) {
  for (const c of corpus) {
    if (pairs) { if (!pairs.some(([id, n]) => id === c.id && Number(n) === rep)) continue; }
    else if (only ? !only.includes(c.id) : (c.set ?? "main") !== set) continue;
    const tk = takes.find((x) => x.id === c.id);
    const r = await take(c, tk, rep).catch((e) => ({ id: c.id, rep, label, error: e.message }));
    rows.push(r);
    if (progress) appendFileSync(progress, `${new Date().toISOString()} ${label} ${r.id} rep ${rep} done=${r.done} first_action_ms=${r.first_action_ms}\n`);
    console.log(JSON.stringify({ id: r.id, rep, at: r.at, first_response_ms: r.first_response_ms, first_action_ms: r.first_action_ms, heard: r.heard, done: r.done, sent: r.sent, heard_text: r.heard_text, early: r.early, credits: r.credits, error: r.error }));
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ label, mode, engine, port, rows }, null, 2));
    await sleep(2000);
  }
}
process.exit(0);
