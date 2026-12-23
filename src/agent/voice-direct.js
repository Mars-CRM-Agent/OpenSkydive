// Voice-direct (prototype, off by default): the voice key's audio goes straight into a realtime session that
// hears the user, answers and calls the tools itself. Nothing is transcribed first: the session's own input
// transcription is only a subtitle, never what a run acts on. Turn it on in config.json:
//   "agent": { "voiceDirect": { "enabled": true, "region": "auto" | "cn" | "global" } }
// The apps then use their realtime audio client (WS /agent/audio, src/agent/audio.js protocol), which hands the
// socket to DirectSession instead of the Gemini Live listener.
//   - Mainland China ("cn"; "auto" reads the system time zone) uses Doubao Seed-Realtime ("realtime": "doubao"),
//     never Google: no Gemini Live, no Mars Voice (Chirp). Elsewhere the Gemini Live provider ("gemini-live", or
//     the account's hosted "mars-live").
//   - A key press opens the session at once; the speech said while it connects (about 1 s) is buffered and sent.
//   - The user speaking while the run works goes into the same session (a barge-in): Live cancels the running
//     tool calls, Doubao cuts its reply; what they said is heard, not re-typed.
//   - Tools go through the same run loop as a typed task: app approvals, high-risk app refusals and every other
//     guard apply unchanged; the model never gets a way around them.
//   - When the session cannot open before any tool ran, the buffered audio is transcribed and goes the usual way
//     (intent check, then a run): on this computer's installed voice model in mainland China (no cloud
//     recognizer there), else Mars Voice. After a tool ran, nothing is replayed: the user is asked whether to go on.
import { heardByRun, rms } from "./audio.js";
import { Gain } from "../voice/gain.js";
import { tidy } from "../voice/live.js";
import { transcribe } from "./voice-direct-fallback.js";

const OPEN_MS = 3000; // a session not open by then counts as failed: the take goes the usual way
const TAKE_MS = 30_000; // audio kept for that fallback

export const DIRECT_INSTRUCTION = "(The user is telling you the task by voice right now. Listen and do what they say.)";
const BUFFER_MS = 10_000; // speech kept while the session connects
const ONSET_GAP_MS = 600;
const CN_ZONES = /^Asia\/(?:Shanghai|Urumqi|Chongqing|Chungking|Harbin|Kashgar)$|^PRC$/;

/** { enabled, region } from config.json's agent.voiceDirect (true is { enabled: true }). */
export function directConfig(cfg) {
  const v = cfg?.agent?.voiceDirect;
  const enabled = v === true || v?.enabled === true || process.env.OPENSKYDIVE_VOICE_DIRECT === "1";
  return { enabled, region: (typeof v === "object" && v?.region) || process.env.OPENSKYDIVE_VOICE_DIRECT_REGION || "auto" };
}

/** Mainland China: set by region, or for "auto" by the system time zone. */
export function inMainland(region = "auto", zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (region === "cn") return true;
  if (region === "global") return false;
  return CN_ZONES.test(String(zone ?? ""));
}

/** The realtime provider for the region, or null: Doubao in mainland China, Gemini Live (own or hosted) elsewhere. */
export function directProvider(providers = [], mainland) {
  const kinds = mainland ? ["doubao"] : ["gemini-live", "mars-live"];
  for (const k of kinds) { const p = providers.find((x) => x.realtime === k); if (p) return p; }
  return null;
}

// A take spoken into a run of ours: the run's realtime session hears it, or a new run starts listening.
export class DirectSession {
  constructor({ runs, ws, log = () => {}, voice = null, mainland, providers, now = Date.now }) {
    Object.assign(this, { runs, ws, log, voice, now });
    const cfg = runs.rt?.cfg;
    this.mainland = mainland ?? inMainland(directConfig(cfg).region);
    this.provider = directProvider(providers ?? cfg?.providers ?? [], this.mainland);
    this.gain = new Gain();
    this.buffer = []; this.buffered = 0; // PCM said before the session was open
    this.heard = ""; this.context = null; this.quietSince = 0;
    this.take = []; this.takeMs = 0; // the take's audio, for the fallback
  }

  send(v) { if (!this.closed) this.ws.send(JSON.stringify(v)); }

  start() {
    if (!this.provider) return this.refuse(this.mainland ? "Voice-direct in mainland China needs a Doubao Seed-Realtime key (Settings > Model > Live video > Doubao)." : "Voice-direct needs Gemini Live (Settings > Model > Live video) or a plan with Mars-Live.");
    this.send({ type: "ready", route: "brain" });
    this.log(`voice direct: ${this.provider.name} (${this.mainland ? "mainland China" : "global"})`);
  }

  refuse(error) { this.log(`voice direct refused: ${error}`); this.send({ type: "error", error }); this.ws.close(); }

  message(m) {
    if (this.closed) return;
    if (typeof m !== "string") return this.audio(m);
    if (m.trim() === "Done") return this.end();
    let v; try { v = JSON.parse(m); } catch { return; }
    if (v.type === "context") this.context = v.context ?? null;
    if (v.type === "end") this.end();
  }

  // The run that hears this take: the active one when its session is ours and open, else a new one.
  attach() {
    const a = this.runs.active;
    if (a && !a.result && a.direct && typeof a.brain?.sendAudio === "function") return this.bind(a, "steer");
    const run = this.runs.start(DIRECT_INSTRUCTION, { provider: this.provider.name, context: this.context });
    run.direct = true;
    run.fallback = null; // a text planner cannot hear the task: on failure the take is transcribed instead (below)
    run.brain.listen = true; run.brain.direct = true;
    run.closed?.then(() => this.ended(run));
    // Not open in time, before any tool ran: stop it and send the take the usual way.
    this.openTimer = setTimeout(() => { if (run.brain.ws?.readyState !== 1 && !run.stats.tool_calls) { this.log(`voice direct: ${this.provider.name} did not open in ${OPEN_MS} ms`); this.fallback(run); } }, OPEN_MS);
    this.openTimer.unref?.();
    // Once the session is open: the buffered speech goes in, and a take that already ended is closed in it.
    this.pump = setInterval(() => {
      if (run.result) return clearInterval(this.pump);
      if (run.brain.ws?.readyState !== 1) return;
      this.flush();
      if (this.buffer.length) return;
      if (this.ending) run.brain.endAudio?.();
      clearInterval(this.pump);
    }, 50);
    this.pump.unref?.();
    return this.bind(run, "start");
  }

  bind(run, action) {
    this.run = run;
    run.brain.onLive = (v) => this.live(v);
    if (run.brain.onCancel === null || run.brain.onCancel === undefined) run.brain.onCancel = () => run.ctl?.abort(new Error("heard"));
    this.send({ type: "dispatch", action, text: "…", run_id: run.id });
    if (action === "start") this.send({ type: "started", run_id: run.id });
    return run;
  }

  audio(raw) {
    if (this.ending || raw.length < 2) return;
    const pcm = this.gain.apply(raw);
    if (this.takeMs < TAKE_MS) { this.take.push(Buffer.from(pcm)); this.takeMs += pcm.length / 32; }
    if (this.gain.loud) { if (!this.quietSince || this.now() - this.quietSince > ONSET_GAP_MS) this.onset(); this.quietSince = this.now(); }
    if (!this.run) {
      if (!this.gain.loud && !this.buffer.length) return;
      try { this.attach(); } catch (e) { return this.refuse(e.message); } // never takes the service down
    }
    const b64 = Buffer.from(pcm).toString("base64");
    if (!this.buffer.length && this.run.brain.sendAudio(b64)) return;
    this.buffer.push(pcm); this.buffered += pcm.length / 32; // ms of 16 kHz PCM16
    while (this.buffered > BUFFER_MS && this.buffer.length) this.buffered -= this.buffer.shift().length / 32;
    this.flush();
  }

  onset() { if (!this.onsetAt) { this.onsetAt = this.now(); this.log("voice direct: speech began"); } }

  // The session opened: what was said while it connected goes in first, in order.
  flush() {
    while (this.buffer.length && this.run?.brain.sendAudio(Buffer.from(this.buffer[0]).toString("base64"))) this.buffered -= this.buffer.shift().length / 32;
  }

  // Subtitles: Gemini Live's inputTranscription, or Doubao's input_audio_transcription events.
  live(v) {
    this.flush();
    const t = v.serverContent?.inputTranscription?.text ?? (/input_audio_transcription\.delta$/.test(v.type ?? "") ? v.delta : null);
    const whole = /input_audio_transcription\.completed$/.test(v.type ?? "") ? (v.transcript ?? v.text ?? "") : null;
    // Doubao's deltas carry the whole utterance so far; Gemini's only the new words.
    if (t) { this.heard = this.heard && t.startsWith(this.heard) ? t : this.heard + t; this.send({ type: "transcript", text: tidy(this.heard), final: false }); }
    if (whole !== null && whole.trim()) this.heard = whole;
    const over = whole !== null || v.toolCall || v.serverContent?.turnComplete || /^response\.function_call_arguments\.done$/.test(v.type ?? "");
    if (!over || !this.heard.trim()) return;
    const text = tidy(this.heard);
    this.heard = "";
    if (!this.firstWords) { this.firstWords = this.now(); this.log(`voice direct: first words ${this.onsetAt ? this.firstWords - this.onsetAt : "?"} ms after speech began`); }
    this.send({ type: "transcript", text, final: true });
    if (this.ending) setTimeout(() => this.finish(), 50); // the subtitle of the last words is out
    heardByRun(this.run, text); // the run's words and thread (kind "voice"): shown, never re-sent as text
  }

  end() {
    if (this.ending) return;
    this.ending = true;
    this.flush();
    if (!this.buffer.length) this.run?.brain.endAudio?.(); // else once the buffer is in (pump)
    if (!this.run) return this.finish();
    setTimeout(() => this.finish(), 8000).unref?.(); // the last words' subtitle usually comes first (live)
  }

  finish() { if (this.finished) return; this.finished = true; this.send({ type: "end" }); this.ws.close(); }

  // The run ended. A session that never opened, before any tool ran, gets its take transcribed and sent the usual
  // way; after a tool ran nothing is replayed and the user is asked.
  ended(run) {
    clearTimeout(this.openTimer);
    const r = run.result;
    if (!r || r.ok || r.state === "stopped" || this.fellBack) return;
    if ((r.tool_calls ?? 0) > 0) { this.log(`voice direct: session of run ${run.id} ended after ${r.tool_calls} tool calls; not replayed`); return; }
    if (/websocket failed|closed during setup|no API key|Node 22|session closed/.test(r.text ?? "")) this.fallback(run);
  }

  // The take goes the usual way: transcribed (voice-direct-fallback.js), checked, then a run. Once per take.
  async fallback(run) {
    if (this.fellBack) return;
    this.fellBack = true;
    if (!run.result) run.stop();
    try {
      const text = await transcribe({ voice: this.voice, mainland: this.mainland, pcm: this.take, account: this.runs.rt?.account, log: this.log });
      if (!text) return this.send({ type: "ignored" });
      const verdict = await this.runs.intent(text, { rewrite: true });
      if (verdict.instruction === false) return this.send({ type: "ignored" });
      const said = verdict.text ?? text;
      const next = this.runs.start(said, { context: this.context });
      this.log(`voice direct: fell back; "${said.slice(0, 60)}" runs as ${next.id}`);
      this.send({ type: "dispatch", action: "start", text: said, run_id: next.id });
      this.send({ type: "started", run_id: next.id });
    } catch (e) {
      this.log(`voice direct fallback failed: ${e.message}`);
      this.send({ type: "error", error: e.message, code: "fallback" });
    }
  }

  close() { clearTimeout(this.openTimer); clearInterval(this.pump); this.closed = true; if (this.run?.brain) this.run.brain.onLive = null; }
}

export { rms };
