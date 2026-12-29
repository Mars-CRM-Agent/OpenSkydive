// Spoken feedback (founder 2026-12-22: "语音用 Gemini API，只有流式视频模型开启才有语音，而不是本地语音合成声音"):
// only a live-video planner speaks, and with its own voice. Gemini Live and Mars-Live (realtime.js) already answer
// in AUDIO, and Doubao Seed-Realtime (doubao.js) speaks every reply; until now that audio was dropped and the apps
// spoke template lines with the system synthesizer. Now the brain hands each message to onVoice, and this module
// passes its audio to the apps as `voice` events on GET /events, never kept for replay (a reconnecting app must
// not hear an old sentence again):
//   {type: "voice", run_id, gen, audio: <base64 PCM16 LE mono>, rate: 24000}   a chunk to play now
//   {type: "voice", run_id, gen, text}                                         what that audio says (transcription)
//   {type: "voice", run_id, gen, flush: "interrupted" | "cancelled"}           stop playing and drop what is queued
// `gen` counts the planner's generations in a run: after the user talks over one, an app drops the rest of that
// generation's chunks and plays the next. A chat planner (screenshot mode: Flare, Ember, a local model) says
// nothing. The text goes to the echo filter (voicedLately, voicecmd.js), so the computer's own voice heard by a
// microphone is never taken as a new instruction.

import { setVoiceSaver } from "./appsettings.js";
import { hearLive } from "./voicegate.js";

const ECHO_LINES = 6;
const RECENT_MS = 8000;

/** What one planner message says about its voice: audio chunks, transcription, or an interruption. */
export function voiceOf(v) {
  const out = { audio: [], text: "", flush: null, done: false, ended: false };
  if (!v || typeof v !== "object") return out;
  // Gemini Live / Mars-Live (BidiGenerateContent).
  const sc = v.serverContent;
  for (const p of sc?.modelTurn?.parts ?? []) {
    const d = p.inlineData;
    if (d?.data && /^audio\//.test(d.mimeType ?? "")) out.audio.push({ data: d.data, rate: rateOf(d.mimeType) });
  }
  if (sc?.outputTranscription?.text) out.text += sc.outputTranscription.text;
  if (sc?.interrupted) out.flush = "interrupted";
  if (v.toolCallCancellation) out.flush = "cancelled";
  if (sc?.turnComplete || v.toolCall) out.done = true;
  if (sc?.generationComplete || out.done) out.ended = true;
  // Doubao Seed-Realtime (OpenAI-realtime-like events: response.output_audio.delta measured 2026-12-22).
  if (typeof v.type === "string") {
    if (/^response\.(?:output_)?audio\.delta$/.test(v.type) && v.delta) out.audio.push({ data: v.delta, rate: 24000 });
    // Its reply text is what its voice says (measured 2026-12-22: output_text.delta, then output_audio.delta).
    if (/^response\.(?:output_text|(?:output_)?audio_transcript)\.delta$/.test(v.type) && v.delta) out.text += v.delta;
    if (v.type === "response.canceled") out.flush = "interrupted";
    if (v.type === "response.done") out.done = out.ended = true;
  }
  return out;
}

const rateOf = (mime) => Number(/rate=(\d+)/.exec(mime ?? "")?.[1]) || 24000;

export class VoiceOut {
  // cast(ev): to the apps now, not kept; runOf(brain): the run a brain plans for (null once it ended);
  // save({name?, pace?}) and read(): store and read the voice settings change_settings changes (appsettings.js);
  // unvoiced(run, text, gen): a live generation ended with words but no audio (Gemini Live sent only its transcription in 6
  // of 9 Windows runs, 2026-12-22), so the words are spoken another way (tts.js); with gen null, a line of its own (the
  // gate's tidied answer, voicegate.js). claimOk(run, text): false when the words claim a thing no tool of the run did;
  // speaks(run): the app asked for voice, so tts.js can speak a tidied line.
  constructor({ cast, runOf, save, read, refresh, unvoiced, claimOk = () => true, speaks = () => false, now = () => Date.now() }) {
    Object.assign(this, { cast, runOf, unvoiced, now, claimOk, speaks });
    if (save) setVoiceSaver(save, read, refresh);
    this.gens = new Map(); // run id -> {gen, open: the generation has spoken, line: its echo entry}
    this.voiced = []; // [{at, text}]: what the apps were given to say lately
    this.sent = []; // [{at, ev}]: voice events of the last RECENT_MS, for an app that connects only now
    this.dropped = new Set(); // runs a newer run replaced (drop): nothing more of them is cast
  }

  /** Every message of a realtime brain. */
  hear(brain, v) {
    const run = this.runOf(brain);
    if (run) this.hearRun(run, v, { live: true });
  }

  /** A message in the Live shape for a known run (a live brain's, `live`, or a Gemini TTS line from tts.js). */
  hearRun(run, v, { live = false } = {}) {
    if (this.dropped.has(run)) return;
    const said = voiceOf(v);
    let g = this.gens.get(run);
    if (!g) {
      g = { gen: 1, open: false, line: null, prev: "", muted: false, audio: false, said: "", filling: null, filled: false, flushed: new Set(), st: null, answered: "" };
      this.gens.set(run, g);
      if (this.gens.size > 20) this.gens.delete(this.gens.keys().next().value);
    }
    // Gemini Live and Mars-Live go through the gate (voicegate.js); Doubao's voice and tts.js lines play as they come.
    if (live && typeof v?.type !== "string") {
      if (said.flush && g.filling != null) {
        g.flushed.add(g.filling);
        if (g.filled) this.cast({ type: "voice", run_id: run, gen: g.filling, flush: said.flush });
        g.filling = null; g.filled = false;
      }
      return hearLive(this, run, g, said, v);
    }
    if (said.flush) {
      if (g.filling != null) {
        g.flushed.add(g.filling);
        if (g.filled) this.cast({ type: "voice", run_id: run, gen: g.filling, flush: said.flush });
        g.filling = null; g.filled = false;
      }
      if (g.open) { this.cast({ type: "voice", run_id: run, gen: g.gen, flush: said.flush }); this.next(g, { remember: false }); }
    }
    if (g.muted) { if (said.done) this.next(g); return; }
    for (const a of said.audio) {
      g.open = g.audio = true;
      this.plays(g, g.line, a.data, a.rate);
      this.cast({ type: "voice", run_id: run, gen: g.gen, audio: a.data, rate: a.rate });
    }
    if (said.text) {
      g.open = true;
      g.said += said.text;
      this.cast({ type: "voice", run_id: run, gen: g.gen, text: said.text });
      this.echo(g, said.text);
      // A generation that only says again what the last one said (Live repeats its answer after a nudge or a
      // check turn; three times in one run on 2026-12-22) is cut: the apps drop the rest of it.
      if (repeats(g.prev, g.line.text)) { this.cast({ type: "voice", run_id: run, gen: g.gen, flush: "repeat" }); g.muted = true; }
    }
    if (live && said.ended && g.said.trim() && !g.audio && !g.muted) {
      // The fill-in keeps this generation's number; the live voice goes on in the next one, so the two never mix.
      const text = g.said.trim(), gen = g.gen;
      g.filling = gen; g.filled = false;
      this.next(g);
      this.unvoiced?.(run, text, gen);
      return;
    }
    if (said.done && g.open) this.next(g);
  }

  /** Audio spoken for a live generation that came without it (tts.js), cast under that generation's number. */
  fill(run, gen, data, rate = 24000) {
    const g = this.gens.get(run);
    if (g?.flushed.has(gen) || this.dropped.has(run)) return false;
    if (g) {
      if (g.filling === gen) g.filled = true;
      this.plays(g, g.last, data, rate);
    }
    this.cast({ type: "voice", run_id: run, gen, audio: data, rate });
    return true;
  }

  /** True when a generation was interrupted or cancelled before its fill-in finished. */
  isFlushed(run, gen) { return this.dropped.has(run) || !!this.gens.get(run)?.flushed.has(gen); }

  // A newer run started (tts.js supersede): the apps stop this run's voice and drop what they hold of it. An app
  // stops only for the generation it is playing, and a line's audio arrives faster than it plays, so the last few
  // generations are all flushed.
  drop(run) {
    this.dropped.add(run);
    if (this.dropped.size > 50) this.dropped.delete(this.dropped.values().next().value);
    const g = this.gens.get(run);
    if (!g) return;
    for (let gen = Math.max(1, g.gen - 3); gen <= g.gen; gen++) {
      g.flushed.add(gen);
      this.cast({ type: "voice", run_id: run, gen, flush: "cancelled" });
    }
    g.filling = null; g.filled = false;
  }

  // An echo line counts from when its audio stops playing, not from when its words arrived: the words come first
  // and the audio faster than it plays, so each chunk adds its length to the generation's end (g.ends). A spoken
  // answer of 7.3 s was heard whole by the microphone and its take reached the intent check 5 s after it ended,
  // past the app's own echo window (2026-12-24, run d43f89a2): it ran as a new task.
  plays(g, line, data, rate) {
    const ms = (Buffer.byteLength(String(data), "base64") / 2 / (rate || 24000)) * 1000;
    g.ends = Math.max(g.ends ?? 0, this.now()) + ms;
    if (line) line.at = Math.max(line.at, g.ends);
  }

  /** Would a line of these words be muted as a repeat of the run's last one? tts.js then does not request it. */
  wouldRepeat(run, text) { const g = this.gens.get(run); return !!g && !g.open && repeats(g.prev, text); }

  /** The run ended: what the apps hold of its answer still plays; a live brain's later messages are dropped (runOf
   * is null), while a spoken answer line (tts.js) still counts on from the run's last generation. */
  end(run) { const g = this.gens.get(run); if (g?.open) this.next(g); }

  /** The user added an instruction to the run: its answer is a first answer again, never held as a repeat or fragment
   * of the earlier result (runs.js steer). */
  steered(run) { const g = this.gens.get(run); if (g) g.answered = ""; }

  next(g, { remember = true } = {}) {
    if (remember && g.line?.text.trim() && !g.muted) g.prev = g.line.text;
    g.last = g.line ?? g.last;
    g.gen++; g.open = g.audio = false; g.line = null; g.muted = false; g.said = ""; g.st = null;
    if (g.flushed.size > 20) g.flushed.clear();
  }

  // The generation's words so far, as one echo line that grows while it speaks.
  echo(g, text) {
    if (!g.line) {
      g.line = { at: Math.max(this.now(), g.ends ?? 0), text: "" };
      this.voiced.push(g.line);
      this.voiced.splice(0, this.voiced.length - ECHO_LINES);
    }
    g.line.text += text;
    g.line.at = Math.max(g.line.at, this.now());
  }

  /** Keeps a voice event a few seconds, for an app whose GET /events opens just after (a cold start's first run). */
  remember(ev) {
    const now = this.now();
    this.sent.push({ at: now, ev });
    while (this.sent.length && (now - this.sent[0].at > RECENT_MS || this.sent.length > 2000)) this.sent.shift();
  }

  /** The voice events of the last RECENT_MS: a fresh connection (no Last-Event-ID) hears them; a reconnect does not. */
  recent() { const since = this.now() - RECENT_MS; return this.sent.filter((s) => s.at >= since).map((s) => s.ev); }

  /** What the apps may be saying aloud now: lines still playing or done less than `ms` ago (voicecmd.js isEcho). */
  lately(ms = 15_000) {
    const since = this.now() - ms;
    return this.voiced.filter((v) => v.at >= since && v.text.trim()).map((v) => v.text.trim());
  }

  /** The same lines with the time each ends ({at, text}; echo-late.js). */
  linesLately(ms = 15_000) { const since = this.now() - ms; return this.voiced.filter((v) => v.at >= since && v.text.trim()).map((v) => ({ at: v.at, text: v.text })); }
}

const bare = (s) => String(s ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");
/** `now` (at least 6 letters) is the start of `before`, or the other way round: the same words again. */
export function repeats(before, now) {
  const a = bare(before), b = bare(now);
  return b.length >= 6 && a.length >= 6 && (a.startsWith(b) || b.startsWith(a));
}

// How the planner speaks, added to a realtime brain's instructions: its voice is the user's spoken feedback. Since
// 2026-12-24 it says the result once and nothing while it starts or works (founder: "不停地说『好的好的』").
// Since 2026-12-25 it says the result in as few words as it needs, no
// acknowledgement, pleasantry or closing offer, nothing claimed that no tool did. voicegate.js holds the voice to it.
// Since 2026-12-27 (Windows retest of v0.1.61): its own language over an English tool note ("My voice is now different."
// for 把你的声音换成男声), apps by their shown name, not "calculatorapp.exe", and an answer the user cut off is not said
// again. An exception that had a result cut off before it was said come back with the next one ("196" never said in
// five instructions in a row) was dropped on 2026-12-28: on the Mac before/after of #343 it made the model re-say cut
// descriptions and earlier results and report a clear before it ran, while main had none of these.
export const VOICE_NOTE = "Your voice: everything you say is played aloud to the user. Speak in the language of the user's request, " +
  "also when a tool result or note is written in English. Name an app as the user named it, or by the name its window shows " +
  "in the user's language (\"计算器\"), never by a process or file name (\"calculatorapp.exe\") or an English name in a Chinese answer. " +
  "Say nothing as you start or while you work, and say nothing in a reply that calls a tool: the screen shows what you are doing. " +
  "When the task is done, say its result once, as briefly as it allows: a result the user can see on the screen in a few words " +
  "(\"已标出三处。\", \"备忘录已打开。\"); for a question or an analysis only the conclusion; when it failed, one sentence on what was not done " +
  "and why. Start with the result itself: never with \"好的\", \"好\", \"没问题\", \"当然\", \"收到\", \"抱歉\", \"OK\" or \"Sure\", and no thanks or " +
  "pleasantries. Never end with an offer or a question back such as \"还需要我做什么吗？\", \"您还有其他吩咐吗？\" or \"请告诉我接下来做什么\". " +
  "Say a thing is done only when a tool call in this task did it and succeeded; otherwise do it first, or say it is not done. " +
  "After a follow-up instruction say only its new result, without the earlier ones again and still in the user's language " +
  "(\"结果是37。\", not \"5乘以5是25，再加上12是37。\"); an answer the user cut off while you " +
  "were saying it is not said again. " +
  "If you are asked to check again or continue after your answer and nothing changed, give the same short answer. Speak earlier " +
  "only to ask the user something you need to decide the task, or to tell them what they must do themselves. When the user " +
  "greets you or asks you something, answer it normally and briefly. Never read out long text, code, links or lists. " +
  "When the task cannot be done, start with the marker in the user's language, \"未完成：\" in Chinese (never the English words " +
  "\"NOT DONE\" in a Chinese answer, whatever a tool result or check says) or \"NOT DONE:\" in English, and say it in one sentence.";

// The base prompt's rule 7 (tools.js) has every partial answer start with "NOT DONE:". A voice model says it aloud,
// in English inside a Chinese answer (Mac live runs, 2026-12-26), so a spoken brain gets the marker per language.
const RULE7 = 'start that answer with "NOT DONE:"';
export const spokenBase = (base) => String(base ?? "").replace(RULE7, 'start that answer with "未完成：" in Chinese or "NOT DONE:" in English');
