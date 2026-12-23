// Spoken feedback outside live video (founder 2026-12-22: "语音默认输出声音用 Gemini API，而不是系统合成声音"): when the
// planner is a screenshot-mode model (Flare, Ember, a local model) and the app asked for voice (POST /agent `speak`),
// the lines narrate.js chooses (an acknowledgement, a progress line, the answer cut for speech) are spoken in the
// picked catalog voice (voiceconf.js; Gemini TTS, or Doubao speech synthesis for a Doubao voice) through the account:
// POST <account api>/api/openskydive/v1/speech {text, voice} with the device token, answered
// as NDJSON (`started`, base64 PCM16 24 kHz `audio`, `done` with the credits it cost, or `error`). Mars bills it in
// plan credits, so the user needs no key of their own. The audio reaches the apps as the same `voice` events a live
// planner's own voice uses (voiceout.js), one generation per line, so playing, barge-in, echo filter and mute are
// the same. Nothing is synthesized on the computer: signed out, without a plan, offline or on a failed line the run
// stays silent and the apps are told once ({type: "voice", run_id, error}) so they can say why.

import { Narrator, briefAnswer } from "./narrate.js";
import { speechVoice } from "./voiceconf.js";

export const SPEECH_PATH = "/api/openskydive/v1/speech";
const COOLDOWN_MS = 10 * 60_000; // after a refusal (signed out, no plan, credits used up) the next lines skip the call
const MAX_CHARS = 600; // the route refuses longer text

/** The reason a refusal is shown with: the route's code, else a network failure. */
export const speechError = (status, code) => code ?? (status === 401 ? "unauthorized" : status === 402 ? "plan_required" : status ? `http_${status}` : "network");

export class SpokenLines {
  // runs: the RunManager (rt.account, rt.cfg.account.api, voice: VoiceOut, runs); fetch and now are injected by tests.
  constructor(runs, { fetch = globalThis.fetch, now = () => Date.now(), log = () => {} } = {}) {
    Object.assign(this, { runs, fetch, now, log });
    this.queues = new Map(); // run id -> promise of the line being spoken
    this.told = new Set(); // runs whose apps were told the voice is unavailable
    this.offUntil = 0;
    this.spent = []; // [{run, credits, seconds}], the last lines' cost (tests, the e2e report)
    this.narrator = new Narrator((ev) => this.say(ev.run_id, ev.text), { instructionOf: (id) => this.runs.runs.get(id)?.instruction });
  }

  /** A run speaks through Gemini TTS when the app asked for voice and its planner has no voice of its own. */
  wants(id) {
    const run = this.runs.runs.get(id);
    return !!run?.speak && !run.live;
  }

  /** Every published event: the narrator picks the lines; a final event speaks the answer. */
  observe(ev) {
    if (!ev?.run_id || !this.wants(ev.run_id)) return;
    if (ev.type === "final" && typeof ev.text === "string") this.say(ev.run_id, briefAnswer(ev.text));
    this.narrator.observe(ev);
  }

  /** Queues one line of a run: lines are spoken in order, each as its own generation. */
  say(run, text, { gen = null } = {}) {
    const line = String(text ?? "").trim().slice(0, MAX_CHARS);
    if (!run || !line) return Promise.resolve();
    const next = (this.queues.get(run) ?? Promise.resolve()).then(() => this.speak(run, line, { gen })).catch((e) => this.log(`tts: ${e.message}`));
    this.queues.set(run, next);
    if (this.queues.size > 20) this.queues.delete(this.queues.keys().next().value);
    return next;
  }

  /** A live run's generation that came with words and no audio (voiceout.js): spoken here when the app wants voice. */
  unvoiced(run, text, gen) {
    if (!this.runs.runs.get(run)?.speak) return Promise.resolve();
    this.log(`tts: run ${run} live answer had no audio; speaking its words`);
    return this.say(run, text, { gen });
  }

  // `gen`: a live generation's number to speak under (its words were already cast); else a line of its own.
  async speak(run, text, { gen = null } = {}) {
    const account = this.runs.rt?.account;
    const api = this.runs.rt?.cfg?.account?.api;
    if (this.now() < this.offUntil) return this.unavailable(run, "unavailable");
    if (!account?.token || !api) return this.unavailable(run, "signed_out");
    const voice = speechVoice(this.runs.rt?.cfg?.agent?.voice);
    let res;
    try {
      res = await this.fetch(new URL(SPEECH_PATH, api), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/x-ndjson", authorization: `Bearer ${account.token}` },
        body: JSON.stringify({ text, ...(voice && { voice }), lang: /[\u3400-\u9fff]/.test(text) ? "zh-CN" : "en" }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch { return this.unavailable(run, "network"); }
    if (!res.ok) {
      const code = await res.json().then((b) => b?.error, () => null);
      if ([401, 402, 403, 404].includes(res.status)) this.offUntil = this.now() + COOLDOWN_MS;
      return this.unavailable(run, speechError(res.status, code));
    }
    const voiceOut = this.runs.voice;
    const fill = gen != null;
    if (!fill) voiceOut.hearRun(run, { serverContent: { outputTranscription: { text } } });
    let ok = false;
    for await (const ev of ndjson(res.body)) {
      if (ev.type === "audio" && ev.pcm) {
        if (fill) voiceOut.fill(run, gen, ev.pcm);
        else voiceOut.hearRun(run, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: ev.pcm } }] } } });
      }
      if (ev.type === "done") {
        ok = true;
        this.spent.push({ run, credits: ev.credits ?? null, seconds: ev.seconds ?? null });
        this.spent.splice(0, this.spent.length - 20);
        this.log(`tts: run ${run} spoke ${ev.seconds ?? "?"} s in ${ev.voice ?? voice ?? "the default voice"}${ev.fallback ? ` (${ev.provider} fallback)` : ""} for ${ev.credits ?? "?"} credits`);
      }
      if (ev.type === "error") break;
    }
    if (!fill) voiceOut.hearRun(run, { serverContent: { turnComplete: true } });
    if (!ok) this.unavailable(run, "speech_failed");
  }

  /** The Settings picker's sample of a voice: {audio: base64 PCM16 24 kHz} or {error}. Free, never billed. */
  preview(voice, lang = "en") { return this.whole({ preview: true, voice, lang }); }

  /** One line in the picked voice as a whole (a payment question, consent/routes.js): the same shape as a sample. */
  synth(text) {
    const voice = speechVoice(this.runs.rt?.cfg?.agent?.voice), line = String(text).slice(0, MAX_CHARS);
    return this.whole({ text: line, ...(voice && { voice }), lang: /[\u3400-\u9fff]/.test(line) ? "zh-CN" : "en" });
  }

  async whole(ask) {
    const account = this.runs.rt?.account;
    const api = this.runs.rt?.cfg?.account?.api;
    if (!account?.token || !api) return { error: "signed_out" };
    try {
      const res = await this.fetch(new URL(SPEECH_PATH, api), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/x-ndjson", authorization: `Bearer ${account.token}` },
        body: JSON.stringify(ask),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) return { error: speechError(res.status, await res.json().then((b) => b?.error, () => null)) };
      const parts = [];
      for await (const ev of ndjson(res.body)) {
        if (ev.type === "audio" && ev.pcm) parts.push(Buffer.from(ev.pcm, "base64"));
        if (ev.type === "error") return { error: ev.error ?? "speech_failed" };
      }
      return parts.length ? { audio: Buffer.concat(parts).toString("base64"), rate: 24000 } : { error: "speech_failed" };
    } catch { return { error: "network" }; }
  }

  // Silent, and the apps are told once per run why (a card note, never a system voice).
  unavailable(run, reason) {
    if (this.told.has(run)) return;
    this.told.add(run);
    if (this.told.size > 50) this.told.delete(this.told.values().next().value);
    this.log(`tts: run ${run} silent (${reason})`);
    this.runs.cast({ type: "voice", run_id: run, error: reason });
  }
}

/** The JSON lines of a streamed body. */
async function* ndjson(body) {
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { try { yield JSON.parse(line); } catch { /* a broken line is skipped */ } }
    }
  }
  if (buf.trim()) { try { yield JSON.parse(buf); } catch { /* ignored */ } }
}
