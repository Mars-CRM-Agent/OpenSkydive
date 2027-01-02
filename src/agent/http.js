// HTTP routes of the built-in agent, for the HUD:
//   POST /agent        {instruction, provider?, max_turns?, context?, thread?, onboarding?} -> {run_id, thread_id}
//                      onboarding "own": the onboarding page's own task; its start and end go to the usage log
//                      as onboarding_own_started and onboarding_own_done (record.js onboardingRecord)
//   POST /agent/onboarding {event: "seen"}                -> {ok}  (the first-task page was shown; kept only while the usage log is on)
//                      thread "continue" (default) joins the current thread unless it has been idle
//                      for 15 min; "new" starts one. A run in progress is stopped first.
//   POST /agent/steer  {run_id?, text, context?}            -> {run_id, thread_id}  (a finished run
//                      continues: the text starts a new run on the same thread)
//   POST /agent/stop   {run_id?}                            -> {run_id, stopped, state}  (answers once the run ended,
//                      at most 5 s: stopped false means it is still running, stopwait.js)
//   POST /agent/intent {text, rewrite?, vocabulary?, ptt?}  -> {instruction, reason, by, text?}  (is a
//                      voice take meant for the agent? with rewrite, also the take cleaned up; never starts a run)
//                      spoken?: [what the app said aloud lately]: a take that is its echo is left out (by "echo");
//                      voice_quiet_ms?: how long the voice was silent when the take began: a short reply after it is kept (echo-reply.js);
//                      "别说话了"-style commands answer {by: "command", voice_feedback} (voicecmd.js);
//                      commands_only: only that check, no model (push-to-talk)
//                      probe: only the exit word list on text the bar shows mid-take, no side effects -> {exit?}
//   GET  /events voice events {type: "voice", run_id, gen, audio | text | flush}: a live-video planner's own voice,
//                sent live with no id and never replayed (voiceout.js)
//   GET  /agent/voice  the live model's voice {name, pace, paces, voices: [{name, style}], all} (voiceconf.js);
//   POST /agent/voice  {name?, pace?} stores them in config.json agent.voice, from the next task
//   POST /agent/early  {take, text, drop?}                 -> {app}  (a voice take's text so far: an "open X" at its head
//                      is started now, before the take ends; drop takes the action back: early.js); a text that is
//                      the apps' own spoken feedback of the last 15 s is left out ({app: null, echo: true})
//   POST /agent/memory/reset {}                             -> {reset: true}  (clears agent-memory.json,
//                      the thread and its observations)
//   GET  /agent/thread  -> {thread_id, observations, current_task, raw_messages (count), observed_until, ...}
//   context: what the HUD saw when the user started speaking or typing, every field optional:
//     {pointer: {x, y}, app, app_name, window_title, element: {role, label, value}} (screen points,
//     top-left origin on the main display); rendered as one line before the user's words.
//   POST /agent/task   {instruction, apps, max_turns?, max_seconds?, approve?, approval_seconds?} -> {run_id}
//                      a task from another app (tasks.js, docs/agent-task.md): 409 while any run is in progress
//   GET  /agent/task?run_id=  -> {run_id, state, text, turns, pending: [approval], steps}
//   POST /agent/task/approve {run_id, approval_id, allow, reason?} -> {run_id, approval_id, allow}
//   WS   /agent/audio  raw microphone audio (PCM16, 16 kHz) straight to the executing agent: audio.js
//   GET  /events       SSE; each `data:` line is one JSON event with `type` and `run_id`.
//                      Replays kept events after Last-Event-ID (or ?after=); without one, replays the
//                      events of ?run_id= or of the run in progress, so a HUD that subscribes just
//                      after POST /agent misses nothing. Then streams live, with a ping every 15 s.
// A run that would plan on a hosted model while the macOS helper lacks Accessibility or Screen Recording is
// refused before any model call: 409 {error, code: "permission", missing: [...]} (permgate.js).
// These endpoints drive the desktop, so browsers are refused: any request with an Origin header,
// and POSTs that are not application/json (no CORS-simple form posts).

import { otherHearing } from "../voice/alt-hearing.js";
import { assertCanRun } from "./permgate.js";
import { onboardingRecord } from "../telemetry/record.js";
import { startScheduled, steerScheduled } from "./sched.js";
import { withPointShots } from "../point/context.js";
import { isEcho, preVerdict, stripEcho, ECHO_MS } from "./voicecmd.js";
import { isReplyAfterVoice } from "./echo-reply.js";
import { exitCommand } from "./exitcmd.js";
import { withBuiltinNames } from "../voice/names.js";
import { needsRewrite } from "../voice/rewrite-need.js";
import { echoResidue } from "./intent-local.js";
import { refreshCatalog, voiceName, voiceState } from "./voiceconf.js";
import { agentSettings, saveAgentSettings } from "./settings.js";
import { noteTake, keepLateReply } from "./echo-late.js";
import { resolveShortcutReply } from "./shortcuts.js";
import { stopAndWait } from "./stopwait.js";
import { normalizeUiLang } from "./narrate.js";

const json = (res, code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString("utf8");
  return s ? JSON.parse(s) : {};
}

export async function agentRoute(req, res, url, runs) {
  if (req.headers.origin) return json(res, 403, { error: "browser requests are not accepted" });
  if (req.method === "GET" && url.pathname === "/events") return events(req, res, url, runs);
  if (req.method === "GET" && url.pathname === "/agent/thread") return json(res, 200, runs.threadInfo());
  if (req.method === "GET" && url.pathname === "/agent/decider") return json(res, 200, runs.deciderInfo());
  if (req.method === "GET" && url.pathname === "/agent/voice") {
    await refreshCatalog(runs.rt?.cfg?.account?.api);
    return json(res, 200, voiceState(agentSettings(runs.rt)));
  }
  if (req.method === "GET" && url.pathname === "/agent/task") {
    const task = runs.tasks.read(url.searchParams.get("run_id"));
    return task ? json(res, 200, task) : json(res, 404, { error: "no such task" });
  }
  if (req.method !== "POST") return json(res, 405, { error: "method not allowed" });
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "content-type must be application/json" });
  let body;
  try { body = await readJson(req); } catch { return json(res, 400, { error: "body is not JSON" }); }
  try {
    if (url.pathname === "/agent") {
      if (body.thread !== undefined && body.thread !== "continue" && body.thread !== "new") throw new Error('thread must be "continue" or "new"');
      const own = body.onboarding === "own";
      if (own) onboarding(runs, "onboarding_own_started");
      let run;
      try {
        const gate = await assertCanRun(runs, body.provider, undefined, body.instruction);
        const context = await withPointShots(runs.rt?.points, body.instruction, body.context, runs.rt?.log);
        const uiLang = normalizeUiLang(body.ui_lang ?? body.lang ?? runs.rt?.cfg?.uiLang ?? process.env.OPENSKYDIVE_UI_LANG ?? process.env.OPENSKYDIVE_LANG);
        run = await startScheduled(runs, body.instruction, { provider: body.provider, maxTurns: body.max_turns, context, thread: body.thread, speak: body.speak === true, uiLang, shortcutOnly: !!gate?.shortcutOnly, missingPermissions: gate?.missing ?? null });
      } catch (e) {
        if (own) onboarding(runs, "onboarding_own_done", { result: { ok: false, state: "error" }, message: e.message });
        throw e;
      }
      if (own) run.closed.then(() => onboarding(runs, "onboarding_own_done", { result: run.result, message: run.endMessage }), () => {});
      return json(res, 200, { run_id: run.id, thread_id: run.threadId });
    }
    if (url.pathname === "/agent/onboarding") {
      if (body.event !== "seen") throw new Error('event must be "seen"');
      onboarding(runs, "onboarding_own_seen");
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/agent/task") {
      const client = String(req.headers["x-openskydive-client"] ?? "").trim().slice(0, 60) || "another app";
      await assertCanRun(runs);
      const run = runs.tasks.start(body, client);
      return json(res, 200, { run_id: run.id });
    }
    if (url.pathname === "/agent/task/approve") {
      const done = runs.tasks.approve(body);
      return done ? json(res, 200, done) : json(res, 404, { error: "no such approval" });
    }
    if (url.pathname === "/agent/steer") {
      await assertCanRun(runs, runs.runs.get(body.run_id)?.provider, undefined, body.text);
      const context = await withPointShots(runs.rt?.points, body.text, body.context, runs.rt?.log);
      const run = await steerScheduled(runs, body.run_id, body.text, context); // sched.js: beside or in order (agent.concurrent)
      return run ? json(res, 200, { run_id: run.id, thread_id: run.threadId }) : json(res, 404, { error: "no such run" });
    }
    if (url.pathname === "/agent/stop") {
      runs.lines.summary.drop(); // stopped work says nothing more
      const r = await stopAndWait(runs, body.run_id);
      return r ? json(res, 200, r) : json(res, 404, { error: "no such run" });
    }
    if (url.pathname === "/agent/early") {
      if (body.drop) { runs.gateAhead?.drop(body.take); await runs.early.undo(body.take, "the take was dropped"); return json(res, 200, { app: null }); }
      // A partial that is the computer's own spoken feedback ("好的，正在打开相册") never starts an early action. A take
      // that already started one is always passed on, so its later text can still settle or undo it.
      noteTake(runs, body); // when the take's sound began, for the echo filter of its final text (echo-late.js)
      if (typeof body.text === "string" && !runs.early.takes?.has(String(body.take ?? "")) && isEcho(body.text, runs.voicedLately(), runs.active?.said ?? [])) return json(res, 200, { app: null, echo: true });
      if (typeof body.text === "string" && body.text.trim()) runs.lines.heard(); // the user is speaking: the spoken summary waits (summary.js)
      if (typeof body.text === "string") runs.gateAhead?.heard(body.take, body.text); // the live gate judges ahead (gate-ahead.js)
      const done = typeof body.text === "string" ? await runs.early.heard(body.take, body.text) : null;
      return json(res, 200, { app: done?.app ?? null });
    }
    if (url.pathname === "/agent/intent") {
      if (typeof body.text !== "string") throw new Error("text is required");
      // Mid-take text (exit words alone are sent after a short quiet, PR #228): no take ended, nothing is logged or held.
      if (body.probe === true) { const exit = exitCommand(body.text); return json(res, 200, exit ? { instruction: false, by: "probe", exit } : { instruction: true, by: "probe" }); }
      runs.lines.heard(); // a take just ended and may start a run: the summary of the work before it waits
      const vocabulary = withBuiltinNames(Array.isArray(body.vocabulary) ? body.vocabulary.filter((w) => typeof w === "string") : []); // names.js
      // Spoken feedback's echo and its voice commands are answered without a model (voicecmd.js).
      // The app's lines (a 5 s window after they play) and the service's own (ECHO_MS after their audio ends): a final take
      // can arrive 6-9 s after the speech that made it (Mars Voice waits for quiet), when the app has let the line go.
      const spoken = [...(Array.isArray(body.spoken) ? body.spoken.filter((w) => typeof w === "string").slice(-6) : []), ...runs.voicedLately(ECHO_MS)];
      const said = runs.active?.said ?? [];
      // A short reply said after the voice stopped ("确认" to "说确认或取消") is the user's, whatever its words (echo-reply.js).
      if (spoken.length && isReplyAfterVoice(body.text, spoken, body.voice_quiet_ms)) { runs.rt.log?.(`agent intent kept a reply said ${Math.round(body.voice_quiet_ms)} ms after the voice`); spoken.length = 0; }
      // Its own voice mixed into the user's words is cut out first; the apps send the returned text (voicecmd.js stripEcho).
      // A short take begun well after its own voice ended, from an app that sends no voice_quiet_ms (echo-late.js).
      if (spoken.length && keepLateReply(runs, body, Array.isArray(body.spoken) ? body.spoken.filter((w) => typeof w === "string") : [], ECHO_MS)) spoken.length = 0;
      const text = spoken.length ? stripEcho(body.text, spoken, said) : body.text;
      // Nothing of the user's left, or only a few stray characters of its voice ("好的文。", intent-local.js echoResidue).
      if (!text.trim() || echoResidue(body.text, text)) { runs.rt.log?.(`agent intent ignored by echo${text.trim() ? " (a residue of its own voice)" : ""}`); return json(res, 200, { instruction: false, reason: "the computer's own voice", by: "echo" }); }
      if (text !== body.text.trim()) runs.rt.log?.(`agent intent cut its own voice out of the take (${body.text.length} -> ${text.length} chars)`);
      const pre = preVerdict(text, { spoken: spoken.length ? spoken : null, said });
      if (pre?.voice_feedback === false) runs.lines.summary.drop(); // "别说了": what was waiting is not said
      if (pre) { runs.rt.log?.(`agent intent ignored by ${pre.by}${pre.exit ? ` (exit ${pre.exit})` : ""}`); return json(res, 200, pre); }
      const cut = text !== body.text.trim() ? { text } : {};
      if (body.commands_only === true) return json(res, 200, { instruction: true, reason: "not a voice command", by: "command", ...cut });
      // Push-to-talk (ptt): meant for the agent; the rewrite runs only when the take may hold a misheard word (rewrite-need.js).
      const alt = typeof body.alt === "string" ? body.alt : otherHearing(text); // the take's other hearing (alt-hearing.js)
      if (body.ptt === true && body.rewrite === true && !alt && !needsRewrite(text, vocabulary)) { runs.rt.log?.("agent intent instruction by ptt 0ms"); return json(res, 200, { instruction: true, reason: "push-to-talk, nothing to correct", by: "ptt", text: text.trim() }); }
      const verdict = await runs.intent(text, { rewrite: body.rewrite === true, vocabulary, ptt: body.ptt === true, alt: alt ?? undefined });
      return json(res, 200, verdict?.instruction && !verdict.text ? { ...verdict, ...cut } : verdict);
    }
    if (url.pathname === "/agent/decider") {
      return json(res, 200, runs.setDecider(body));
    }
    if (url.pathname === "/agent/voice/preview") { // the Settings picker's sample: {audio, rate} or {error}
      const voice = voiceName(body.name);
      return voice ? json(res, 200, await runs.lines.preview(voice, String(body.lang ?? "en"))) : json(res, 400, { error: "unknown voice" });
    }
    if (url.pathname === "/agent/voice") return json(res, 200, voiceState(saveAgentSettings(runs.rt, { voice: Object.fromEntries(["name", "pace"].filter((k) => body[k] !== undefined).map((k) => [k, body[k]])) })));
    if (url.pathname === "/agent/shortcut-reply") return json(res, 200, { ok: resolveShortcutReply(body) });
    if (url.pathname === "/agent/memory/reset") {
      runs.resetMemory();
      return json(res, 200, { reset: true });
    }
    if (url.pathname === "/agent/runs") {
      return json(res, 200, { runs: [...runs.runs.values()].map((r) => ({ run_id: r.id, instruction: r.instruction, result: r.result ?? null })) });
    }
  } catch (e) {
    return json(res, e.status ?? 400, { error: e.message, ...e.extra });
  }
  return json(res, 404, { error: "not found" });
}

function events(req, res, url, runs) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
  res.write(": openskydive events\n\n");
  const raw = req.headers["last-event-id"] ?? url.searchParams.get("after");
  const only = url.searchParams.get("run_id");
  let after = raw != null && raw !== "" ? Number(raw) : NaN;
  if (Number.isFinite(after) && after > runs.seq) after = NaN;
  if (!Number.isFinite(after)) {
    const id = only ?? runs.active?.id ?? null;
    const first = id ? runs.events.find((e) => e.run_id === id) : null;
    after = first ? first.seq - 1 : runs.seq;
  }
  const send = (ev) => {
    if (only && ev.run_id !== only) return;
    const { seq, ...rest } = ev;
    res.write(`id: ${seq}\ndata: ${JSON.stringify(rest)}\n\n`);
  };
  const off = runs.subscribe(send, after);
  const offVoice = runs.listenVoice?.((ev) => { if (!only || ev.run_id === only) res.write(`data: ${JSON.stringify(ev)}\n\n`); }, raw == null || raw === "");
  const beat = setInterval(() => res.write(": ping\n\n"), 15000);
  req.on("close", () => { clearInterval(beat); off(); offVoice?.(); });
}

// One onboarding first-task event to the usage log, which keeps it only while the log is on (usage.js event()).
function onboarding(runs, name, run = null) {
  try { runs.rt?.usage?.event(onboardingRecord({ name, run })); } catch { /* never fails the request */ }
}
