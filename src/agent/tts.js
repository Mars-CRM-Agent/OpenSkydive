// Spoken feedback outside live video (founder 2026-12-22: "语音默认输出声音用 Gemini API，而不是系统合成声音"): when the
// planner is a screenshot-mode model (Flare, Ember, a local model) and the app asked for voice (POST /agent `speak`),
// the summary summary.js makes of a stretch of work (one line when it is done; a failure or question at once) is spoken in the
// picked catalog voice (voiceconf.js; Gemini TTS, or Doubao speech synthesis for a Doubao voice) through the account:
// POST <account api>/api/openskydive/v1/speech {text, voice} with the device token, answered
// as NDJSON (`started`, base64 PCM16 24 kHz `audio`, `done` with the credits it cost, or `error`). Mars bills it in
// plan credits, so the user needs no key of their own. The audio reaches the apps as the same `voice` events a live
// planner's own voice uses (voiceout.js), one generation per line, so playing, barge-in, echo filter and mute are
// the same. Nothing is synthesized on the computer: signed out, without a plan, offline or on a failed line the run
// stays silent and the apps are told once ({type: "voice", run_id, error}) so they can say why.

import { Summary } from "./summary.js";
import { speechVoice, speechConfig } from "./voiceconf.js";

export const SPEECH_PATH = "/api/openskydive/v1/speech";
export const GEMINI_TTS_MODEL = "gemini-2.5-flash-preview-tts";
const GEMINI_TTS_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const COOLDOWN_MS = 10 * 60_000; // after a refusal (signed out, no plan, credits used up) the next lines skip the call
const MAX_CHARS = 600; // the route refuses longer text
const rateOf = (mime) => Number(/rate=(\d+)/.exec(mime ?? "")?.[1]) || 24000;

/** The reason a refusal is shown with: the route's code, else a network failure. */
export const speechError = (status, code) => code ?? (status === 401 ? "unauthorized" : status === 402 ? "plan_required" : status ? `http_${status}` : "network");

export class SpokenLines {
  // runs: the RunManager (rt.account, rt.cfg.account.api, voice: VoiceOut, runs); fetch and now are injected by tests.
  constructor(runs, { fetch = globalThis.fetch, now = () => Date.now(), log = () => {}, summary = {} } = {}) {
    Object.assign(this, { runs, fetch, now, log });
    this.queues = new Map(); // run id -> promise of the line being spoken
    this.told = new Set(); // runs whose apps were told the voice is unavailable
    this.offUntil = 0;
    this.offReason = null; // the refusal that started the pause: later runs are told the same reason
    this.spent = []; // [{run, credits, seconds}], the last lines' cost (tests, the e2e report)
    this.answers = new Map(); // run id -> {turn: text of the turn so far, last: the last answer turn, kept: answers a steer overtook}
    this.cancelled = new Set(); // runs a newer run replaced: their lines stop and are never requested (supersede)
    this.summary = new Summary((run, text) => this.say(run, text), { busy: () => { const a = this.runs.active; return !!a && !a.result; }, ...summary });
  }

  /** A run speaks through Gemini TTS when the app asked for voice and its planner has no voice of its own. */
  wants(id) {
    const run = this.runs.runs.get(id);
    return !!run?.speak && !run.live;
  }

  /** Every published event: a run's answer joins the summary; a run the user stopped says nothing. */
  observe(ev) {
    if (ev?.run_id && ["text", "turn", "status"].includes(ev.type) && this.wants(ev.run_id)) return this.track(ev);
    if (ev?.type !== "final" || typeof ev.text !== "string" || !ev.run_id || !this.wants(ev.run_id)) return;
    const run = this.runs.runs.get(ev.run_id);
    if (run?.result?.state === "stopped" || /^(Error: )?(steered|stopped)( by the user)?\.?$/i.test(ev.text.trim())) return; // an interruption is not a result to say
    const kept = this.answers.get(ev.run_id)?.kept ?? []; this.answers.delete(ev.run_id);
    for (const k of kept) this.summary.result(ev.run_id, k, { words: run?.instruction ?? "" });
    this.summary.result(ev.run_id, ev.text, { ok: ev.ok !== false, words: run?.instruction ?? "" });
  }

  // A steered run answers each instruction in turn but ends with only the last answer: an answer turn that a steer
  // overtook (12 x 8 = 96, then "再加上一百") is kept for the summary. An answer the judge sent back is not.
  track(ev) {
    const a = this.answers.get(ev.run_id) ?? { turn: "", last: "", kept: [] };
    this.answers.set(ev.run_id, a);
    if (ev.type === "text") a.turn += ev.delta ?? ev.text ?? "";
    else if (ev.type === "turn") { a.last = ev.tool_calls?.length ? "" : a.turn.trim(); a.turn = ""; }
    else if (ev.message === "steered" && a.last) { a.kept.push(a.last); a.last = ""; }
    else if (ev.message === "verifying") a.last = "";
    if (this.answers.size > 50) this.answers.delete(this.answers.keys().next().value);
  }

  // A new run started (RunManager.start): the lines older runs are saying or still have queued stop now, in the apps
  // too (founder 2026-12-25: the next task had begun and the voice still told the last one's result; an 11.84 s line
  // was made 2 s after the new task started). Answers the summary still holds wait and are said with the new result.
  supersede(id) {
    const voice = this.runs.voice;
    for (const run of new Set([...this.queues.keys(), ...(voice?.gens?.keys?.() ?? [])])) {
      if (run === id || this.cancelled.has(run)) continue;
      this.cancelled.add(run);
      voice?.drop?.(run);
    }
    if (this.cancelled.size > 50) this.cancelled.delete(this.cancelled.values().next().value);
  }

  /** The user is speaking (POST /agent/early): the summary waits until they are done. */
  heard() { this.summary.heard(); }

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

  // The user's own Gemini API key, for direct Gemini TTS fallback: a BYOK Gemini Live run's (never a hosted Mars-Live
  // device token), or a screenshot-mode planner's that calls the Gemini API itself. Another planner's key (the
  // signed-out free credits' install token, the hosted gateway's device token, another provider's key) is no Gemini
  // key: trying it failed with HTTP 400 and hid the reason the line was refused (signed out, no plan, no credits).
  geminiKey(run) {
    const r = this.runs.runs.get(run), b = r?.brain;
    if (!b || b.hosted || typeof b.apiKey !== "string" || !b.apiKey) return null;
    return r.live || isGeminiApi(b.baseUrl) ? b.apiKey : null;
  }

  // `gen`: a live generation's number to speak under (its words were already cast); else a line of its own.
  async speak(run, text, { gen = null } = {}) {
    if (this.cancelled.has(run) || (gen != null && this.runs.voice?.isFlushed?.(run, gen))) return;
    const account = this.runs.rt?.account;
    const api = this.runs.rt?.cfg?.account?.api;
    if (gen == null && this.runs.voice?.wouldRepeat?.(run, text)) return;
    const byok = this.geminiKey(run);
    if (this.now() < this.offUntil) {
      if (byok) return this.speakGemini(run, text, { gen, apiKey: byok });
      return this.unavailable(run, this.offReason ?? "unavailable");
    }
    // The HTTP front (fork 2027-01-01): with cfg.agent.ttsUrl / OPENSKYDIVE_TTS_URL set, the line is
    // synthesized there instead of through the account's speech route — no account, no credits. The queue,
    // supersede, cooldown and the voice events below are the same; without the URL nothing changes here.
    const ttsUrl = this.runs.rt?.cfg?.agent?.ttsUrl;
    if (ttsUrl) return this.speakHttp(run, text, { gen, ttsUrl });
    if (!account?.token || !api) {
      if (byok) return this.speakGemini(run, text, { gen, apiKey: byok });
      return this.unavailable(run, "signed_out");
    }
    const voice = speechVoice(this.runs.rt?.cfg?.agent?.voice);
    let res;
    const asked = this.now();
    try {
      res = await this.fetch(new URL(SPEECH_PATH, api), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/x-ndjson", authorization: `Bearer ${account.token}` },
        body: JSON.stringify({ text, ...(voice && { voice }), lang: /[\u3400-\u9fff]/.test(text) ? "zh-CN" : "en" }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      if (byok) return this.speakGemini(run, text, { gen, apiKey: byok });
      return this.unavailable(run, "network");
    }
    if (!res.ok) {
      const reason = speechError(res.status, await res.json().then((b) => b?.error, () => null));
      if ([401, 402, 403, 404].includes(res.status)) Object.assign(this, { offUntil: this.now() + COOLDOWN_MS, offReason: reason });
      if (byok) return this.speakGemini(run, text, { gen, apiKey: byok });
      return this.unavailable(run, reason);
    }
    const voiceOut = this.runs.voice;
    const fill = gen != null;
    if (!fill) voiceOut.hearRun(run, { serverContent: { outputTranscription: { text } } });
    let ok = false, heard = false;
    for await (const ev of ndjson(res.body)) {
      if ((fill && voiceOut.isFlushed?.(run, gen)) || this.cancelled.has(run)) return; // leaving the loop closes the stream
      if (ev.type === "audio" && ev.pcm) {
        if (!heard) { heard = true; this.log(`tts: run ${run} first audio ${this.now() - asked} ms after the line was asked`); }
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
    if (!ok) {
      if (byok) return this.speakGemini(run, text, { gen, apiKey: byok });
      this.unavailable(run, "speech_failed");
    }
  }

  // The HTTP front (voice-api on the Mac Studio): POST {text, voice, lang}, answered with raw PCM16 LE
  // mono and its rate in the X-Sample-Rate header. {pcm: base64, rate}, or {error} like the other routes.
  async httpSpeech(ask, ttsUrl) {
    let res;
    try {
      res = await this.fetch(ttsUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ask),
        signal: AbortSignal.timeout(30_000),
      });
    } catch { return { error: "network" }; }
    if (!res.ok) return { error: speechError(res.status) };
    try {
      const pcm = Buffer.from(await res.arrayBuffer());
      if (!pcm.length) return { error: "speech_failed" };
      return { pcm: pcm.toString("base64"), rate: Number(res.headers.get("x-sample-rate")) || 24000 };
    } catch { return { error: "network" }; }
  }

  // One line through the HTTP front, as the account route's audio reaches the apps: the same voice events,
  // one generation per line, so playing, barge-in, echo filter and mute are the same.
  async speakHttp(run, text, { gen = null, ttsUrl }) {
    const voiceOut = this.runs.voice;
    const fill = gen != null;
    if (fill && voiceOut.isFlushed?.(run, gen)) return;
    const voice = speechVoice(this.runs.rt?.cfg?.agent?.voice);
    const asked = this.now();
    const got = await this.httpSpeech({ text, ...(voice && { voice }), lang: /[\u3400-\u9fff]/.test(text) ? "zh-CN" : "en" }, ttsUrl);
    if (got.error) return this.unavailable(run, got.error);
    if (fill && voiceOut.isFlushed?.(run, gen)) return;
    this.log(`tts: run ${run} first audio ${this.now() - asked} ms after the line was asked`);
    if (!fill) voiceOut.hearRun(run, { serverContent: { outputTranscription: { text } } });
    if (fill) voiceOut.fill(run, gen, got.pcm, got.rate);
    else voiceOut.hearRun(run, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: `audio/pcm;rate=${got.rate}`, data: got.pcm } }] } } });
    if (!fill) voiceOut.hearRun(run, { serverContent: { turnComplete: true } });
    this.log(`tts: run ${run} spoke via the HTTP front at ${got.rate} Hz`);
  }

  // Direct Gemini TTS API for a BYOK live run whose Live session returned text without audio (no system voice).
  async speakGemini(run, text, { gen = null, apiKey }) {
    const voiceOut = this.runs.voice;
    const fill = gen != null;
    if (fill && voiceOut.isFlushed?.(run, gen)) return;
    let res;
    try {
      res = await this.fetch(`${GEMINI_TTS_BASE}/${GEMINI_TTS_MODEL}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: `Read aloud verbatim: ${text}` }] }],
          generationConfig: { responseModalities: ["AUDIO"], ...speechConfig(this.runs.rt?.cfg?.agent?.voice) },
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch { return this.unavailable(run, "network"); }
    if (!res.ok) return this.unavailable(run, speechError(res.status));
    const body = await res.json().catch(() => null);
    if (fill && voiceOut.isFlushed?.(run, gen)) return;
    const parts = (body?.candidates?.[0]?.content?.parts ?? []).map((p) => p.inlineData).filter((d) => d?.data && /^audio\//.test(d.mimeType ?? ""));
    if (!parts.length) return this.unavailable(run, "speech_failed");
    if (!fill) voiceOut.hearRun(run, { serverContent: { outputTranscription: { text } } });
    let bytes = 0, rate = 24000;
    for (const d of parts) {
      if (fill && voiceOut.isFlushed?.(run, gen)) return;
      rate = rateOf(d.mimeType);
      bytes += Buffer.from(d.data, "base64").length;
      if (fill) voiceOut.fill(run, gen, d.data, rate);
      else voiceOut.hearRun(run, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: `audio/pcm;rate=${rate}`, data: d.data } }] } } });
    }
    if (!fill) voiceOut.hearRun(run, { serverContent: { turnComplete: true } });
    this.log(`tts: run ${run} spoke ${Math.round((bytes / (rate * 2)) * 10) / 10} s via ${GEMINI_TTS_MODEL}`);
  }

  /** The Settings picker's sample of a voice: {audio: base64 PCM16 24 kHz} or {error}. Free, never billed. */
  preview(voice, lang = "en") { return this.whole({ preview: true, voice, lang }); }

  /** One line in the picked voice as a whole (a payment question, consent/routes.js): the same shape as a sample. */
  synth(text) {
    const voice = speechVoice(this.runs.rt?.cfg?.agent?.voice), line = String(text).slice(0, MAX_CHARS);
    return this.whole({ text: line, ...(voice && { voice }), lang: /[\u3400-\u9fff]/.test(line) ? "zh-CN" : "en" });
  }

  async whole(ask) {
    // The HTTP front answers a whole line the same way (fork 2027-01-01): raw PCM16 + X-Sample-Rate.
    const ttsUrl = this.runs.rt?.cfg?.agent?.ttsUrl;
    if (ttsUrl) {
      const got = await this.httpSpeech(ask, ttsUrl);
      return got.error ? got : { audio: got.pcm, rate: got.rate };
    }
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

/** A base URL on the Gemini API's own host (generativelanguage.googleapis.com). */
function isGeminiApi(url) {
  try { return new URL(url).hostname === new URL(GEMINI_TTS_BASE).hostname; } catch { return false; }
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
