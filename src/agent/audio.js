// WS /agent/audio: raw microphone audio straight to the executing agent (route A, docs/voice-realtime.md), with
// no speech recognizer and no /agent/intent call in between. The app streams binary frames of PCM16 LE, 16 kHz
// mono, 20 to 40 ms each, and may send text frames: {"type":"context","context":{...}} (what was under the
// pointer, as for POST /agent) and "Done" (the take ended). ?ptt=1 marks push-to-talk: all of it is for the agent.
// ?wait=1 (voice mode the app started by itself) opens the listener's Live session only on speech (listen-wait.js).
// Where the audio goes is picked when speech starts (a loud chunk after a pause), never in mid-utterance:
//   - into the running realtime planner's own Live session (RealtimeBrain.sendAudio), which hears the user and
//     changes course in its next generation; what it heard joins the run's words and its thread (kind "voice");
//   - else into the listener (listener.js), a Live session that starts, steers and stops runs of any planner.
// Text frames back: {type:"ready"}, {type:"route", route:"brain"|"listener"}, {type:"transcript", text, final}
// (Live's input transcription, for display only: nothing waits for it), {type:"dispatch", action:"start"|
// "continue"|"steer"|"stop"|"exit", text?, run_id?, exit?: "voice"|"app"}, {type:"started", run_id}, {type:"ignored"} (the last words were not
// for the agent), {type:"error", error} and, after "Done",
// {type:"end"} before the socket closes. Browsers are refused (any Origin header), as on the HTTP routes.
import { acceptWebSocket } from "../voice/ws.js";
import { RealtimeBrain } from "./realtime.js";
import { Listener } from "./listener.js";
import { SpeechWait } from "./listen-wait.js";
import { Gain } from "../voice/gain.js";
import { SPEECH } from "../voice/speech-log.js";
import { tidy } from "../voice/live.js";
import { exitCommand } from "./exitcmd.js";
import { DirectSession, currentDirectConfig, inMainland } from "./voice-direct.js";
import { DuplexSession } from "./voice-duplex.js";
// A voice-direct run whose realtime session is open: a take goes into it (a barge-in), not to a new judge.
const activeDirect = (runs) => { const a = runs.active; return !!(a && !a.result && a.direct && typeof a.brain?.sendAudio === "function"); };

const ONSET_GAP_MS = 600; // quiet before a loud chunk that makes it the start of a new utterance
const END_WAIT_MS = 2500; // after "Done": time for the last words' dispatch before the socket closes

export function audioUpgrade(req, socket, url, runs, log = () => {}, { open, voice } = {}) {
  if (url.pathname !== "/agent/audio") return false;
  if (req.headers.origin) { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return true; }
  const ws = acceptWebSocket(req, socket);
  if (!ws) return true;
  const ptt = url.searchParams.get("ptt") === "1";
  // Voice-direct (config agent.voiceDirect, off by default; the Windows labs switch): full duplex outside mainland
  // China (founder 2026-12-31: the voice model judges whether it is an instruction, a brain executes and thinks). The
  // account's Mars-Live hears the microphone and starts, steers or stops the task the planner runs (listener.js);
  // the session keeps listening while the task works. Mainland China keeps the Doubao direct session (voice-direct.js).
  const direct = currentDirectConfig(runs.rt);
  // brain "parallel": the brain run listens from the first word while the listener judges (voice-duplex.js).
  const s = direct.enabled && inMainland(direct.region) ? new DirectSession({ runs, ws, log, voice, ptt })
    : direct.enabled && direct.brain === "parallel" && !activeDirect(runs) ? new DuplexSession({ runs, ws, log, voice, ptt })
    : new AudioSession({ runs, ws, log, ptt, wait: !ptt && url.searchParams.get("wait") === "1", open, hosted: direct.enabled, brainMode: direct.brain });
  ws.on("message", (m) => s.message(m));
  ws.on("close", () => s.close());
  s.start();
  return true;
}

export class AudioSession {
  constructor({ runs, ws, log = () => {}, ptt = false, wait = false, open, hosted = false, brainMode }) {
    Object.assign(this, { runs, ws, log });
    this.closed = false;
    this.route = "listener";
    this.brain = null;
    this.quietSince = 0; // when the last loud chunk was (0: none yet, so the first loud one is an onset)
    this.heard = "";
    this.ear = (runs.rt?.consent?.speech ?? SPEECH).stream(); // when the user spoke, for a payment question (consent/alone.js)
    this.gain = new Gain(); // a quiet microphone is brought up to speech level (gain.js)
    this.listener = new Listener({
      runs, ptt, hosted, brainMode, send: (v) => this.send(v), onLive: (v) => this.live(v), ...(open && { open }),
      onFail: (e) => this.fail(e),
      // After "Done", the socket closes once the listener has acted on the last words (its tool call comes
      // about 100 ms after their transcript).
      // Hosted: a moment longer, so the relay's usage of that last generation reaches the log (live-cost.js).
      onAnswer: () => { if (this.ending) hosted ? setTimeout(() => this.finish(), 1200).unref?.() : this.finish(); },
    });
    this.wait = wait ? new SpeechWait(this.listener, { log }) : null;
  }

  send(v) { if (!this.closed) this.ws.send(JSON.stringify(v)); }

  start() {
    (this.wait ? this.listener.prepare() : this.listener.start()).then(() => {
      this.log("voice: realtime audio ready");
      this.send({ type: "ready", route: this.route });
    }, (e) => this.fail(e));
  }

  fail(e) {
    this.log(`voice: realtime audio refused: ${e.message}`);
    this.send({ type: "error", error: e.message });
    this.ws.close();
  }

  message(m) {
    if (this.closed) return;
    if (typeof m !== "string") return this.audio(m);
    if (m.trim() === "Done") return this.end();
    let v;
    try { v = JSON.parse(m); } catch { return; }
    if (v.type === "context") this.listener.context = v.context ?? null;
    if (v.type === "end") this.end();
  }

  // The open payment question (consent/gate.js): the user's words then answer it and go nowhere else.
  get paying() { return this.runs.rt?.consent?.current ?? null; }

  audio(raw) {
    if (this.ending || raw.length < 2) return;
    if (this.paying && this.route === "brain") this.pick(); // speech into a live planner would cancel the held step
    this.ear(Float32Array.from({ length: raw.length >> 1 }, (_, i) => raw.readInt16LE(i * 2) / 32768));
    const pcm = this.gain.apply(raw);
    const now = Date.now();
    if (this.gain.loud) {
      if (!this.quietSince || now - this.quietSince > ONSET_GAP_MS) { this.pick(); this.onset = now; }
      this.quietSince = now;
      this.unsaid = true; // speech that no final transcript has closed yet
    }
    if (this.route === "brain" && this.brain?.sendAudio(Buffer.from(pcm).toString("base64"))) return;
    if (this.route === "brain") this.pick(); // the run ended or its session closed: the listener hears the rest
    if (this.wait) this.wait.audio(raw, pcm);
    else this.listener.audio(pcm);
  }

  // The executing agent hears the user itself while it is a realtime planner with an open session.
  pick() {
    const run = this.paying ? null : this.runs.active;
    const brain = run && !run.result && run.brain instanceof RealtimeBrain && run.brain.ws?.readyState === 1 ? run.brain : null;
    if (brain === this.brain) return;
    if (this.brain) this.brain.onLive = this.brain.onCancel = null;
    if (!this.brain && brain) this.listener.end(); // the utterance the listener heard last is over
    this.brain = brain;
    this.run = brain ? run : null;
    if (brain) {
      brain.onLive = (v) => this.live(v);
      // Live cancelled the calls whose steps run now: abort the steps (the session stays; no turn waits).
      brain.onCancel = () => run.ctl?.abort(new Error("heard"));
    }
    this.route = brain ? "brain" : "listener";
    this.log(`voice: realtime audio to the ${this.route}`);
    this.send({ type: "route", route: this.route });
  }

  // Live's input transcription, shown as it comes; final at the end of the spoken turn.
  live(v) {
    const t = v.serverContent?.inputTranscription?.text;
    if (t) {
      this.heard += t;
      this.send({ type: "transcript", text: tidy(this.heard), final: false });
    }
    const over = v.voiceActivity?.type === "ACTIVITY_END" || v.toolCall || v.serverContent?.turnComplete || v.serverContent?.generationComplete;
    if (!over || !this.heard.trim()) return;
    const text = tidy(this.heard);
    this.heard = "";
    this.unsaid = false;
    this.send({ type: "transcript", text, final: true });
    if (this.paying) this.runs.rt.consent.heard(this.paying.id, text, Date.now() - (this.onset ?? Date.now()));
    else if (this.route === "brain") {
      // The listener checks its own words (listener.js exit); a realtime planner hearing the user is checked here.
      const exit = exitCommand(text);
      if (exit) {
        if (this.run && !this.run.result) this.runs.stop(this.run.id);
        this.send({ type: "dispatch", action: "exit", exit, text });
        return;
      }
      if (this.run) heardByRun(this.run, text);
    }
    if (this.ending && this.route === "brain") this.finish();
  }

  // The take ended: Live closes the spoken turn now, and the socket closes once it is acted on.
  end() {
    if (this.ending) return;
    this.ending = true;
    if (this.route === "brain") this.brain?.ws?.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    else this.listener.end();
    this.endTimer = setTimeout(() => this.finish(), END_WAIT_MS);
    if (!this.unsaid && !this.heard.trim()) this.finish(); // nothing said since the last words were acted on
  }

  // After the last words' dispatch (the listener's tool call, which may wait for the permission check).
  finish() {
    if (this.finished) return;
    this.finished = true;
    clearTimeout(this.endTimer);
    Promise.resolve(this.listener.inflight).finally(() => { this.send({ type: "end" }); this.ws.close(); });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.endTimer);
    if (this.brain) this.brain.onLive = this.brain.onCancel = null;
    this.listener.close();
  }
}

// Words a realtime planner heard as audio: they count as the user's words of the run (tool gates read them)
// and enter its thread, marked so the session is not sent them again as text (realtime.js).
export function heardByRun(run, text) {
  run.said?.push(text);
  run.thread?.push({ role: "user", content: text }, { kind: "voice", run: run.id });
}

export function rms(pcm) {
  const n = pcm.length >> 1;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) { const x = pcm.readInt16LE(i * 2); sum += x * x; }
  return Math.sqrt(sum / n);
}
