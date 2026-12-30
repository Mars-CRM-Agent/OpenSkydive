// One app take on Mars Voice (mars.js): the app streams its microphone here for as long as it listens, and a
// dictation on the account server (a "burst") exists only while the voice activity gate (gate.js) hears speech.
// A burst opens on speech with the pre-roll before it, gets "stop" after 2 s without speech (0.8 s after a word
// said alone, gate.js), and its settled
// text comes back as final segments; the take goes on and the next speech opens the next burst. A burst also
// stops when the app sends no audio for 3 s (a microphone that stopped while the socket stayed open) and when
// it heard no words in 12 s (steady noise taken for speech: the gate's floor is raised to it). The app's "Done"
// stops the open burst, or sends one for speech the gate was still judging, and the take ends (is_eof) once
// every burst has settled; a take that heard nothing ends at once. A burst the server could not transcribe is
// dropped without an error, since the gate may have opened it on noise.
import { differs, firstPass } from "./alt-hearing.js";
import { SpeechGate, level } from "./gate.js";
import { SPEECH } from "./speech-log.js";

const CLIENT_SILENT_MS = 3000;
const NO_WORDS_MS = 12000;
const PENDING_ONSET = 3; // voiced frames (60 ms) that still make a burst when the take ends
// The server settles text in pieces that can end mid-word ("打开相册，不对，打" | "开计算器，…", measured 2026-12-21):
// settled text becomes an utterance (a final segment) only once it ends a sentence or its burst is over; until
// then the apps get it as partial text, so they see words as they settle and never act on half a sentence.
const SENTENCE_END = /[。！？!?.…]["'”’）)]*$/;

export class MarsRelay {
  /**
   * `dial(onMessage, onEnd)`: opens a dictation on the server, returns { send(Buffer), stop(), close() }.
   * `onResult`: {type: "result", text, segment, is_final, is_eof} or {type: "error", message}.
   */
  constructor(dial, onResult, log = () => {}, { words, pcm16, gate = new SpeechGate(), now = Date.now, speech = SPEECH } = {}) {
    Object.assign(this, { dial, onResult, log, words, pcm16, gate, now, speech });
    this.burst = null; // the burst taking audio
    this.settling = new Set(); // bursts stopped, waiting for their last words
    this.segment = 0;
    this.ended = false;
    this.finishing = false;
    this.stats = { bursts: 0, bytes: 0, audio: 0, started: now() };
    this.lastAudio = now();
    this.loudest = 0;
    this.timer = setInterval(() => this.tick(), 500);
    this.timer.unref?.();
  }

  feed(samples) {
    if (this.ended || this.finishing) return;
    this.lastAudio = this.now();
    this.stats.audio += samples.length;
    const out = [];
    this.gate.push(samples, (frame, event, preRoll) => {
      if (event === "start") { this.open("speech"); out.push(...preRoll); return; }
      if (!this.burst) return;
      out.push(frame);
      this.loudest = Math.max(this.loudest, level(frame));
      if (event === "end") { this.send(out.splice(0)); this.stop("trailing silence"); }
    });
    this.send(out);
  }

  /** The app's "Done": the last audio has come. */
  done() {
    if (this.ended || this.finishing) return;
    this.finishing = true;
    if (!this.burst && this.gate.pending >= PENDING_ONSET) { this.open("speech at the end"); this.send(this.gate.preRoll()); }
    if (this.burst) this.stop("done");
    this.settle();
  }

  close() {
    if (this.ended) return;
    this.end();
    for (const b of [this.burst, ...this.settling]) { b?.socket.close(); b?.said.settle(""); }
    this.burst = null;
    this.settling.clear();
  }

  open(why) {
    const b = { opened: this.now(), bytes: 0, heard: false, id: ++this.stats.bursts, said: this.speech.burst() };
    this.loudest = 0;
    b.socket = this.dial((m) => this.message(b, m), (r) => this.closed(b, r));
    this.burst = b;
    this.log(`voice: Mars Voice burst ${b.id} opened (${why})`);
  }

  send(frames) {
    const b = this.burst;
    if (!b || !frames.length) return;
    const pcm = Buffer.concat(frames.map((f) => this.pcm16(f)));
    b.bytes += pcm.length;
    this.stats.bytes += pcm.length;
    b.socket.send(pcm);
  }

  stop(why) {
    const b = this.burst;
    if (!b) return;
    this.burst = null;
    b.why = why;
    this.log(`voice: Mars Voice burst ${b.id} stopped (${why})`); // trailing silence: speech ended 2 s before (gate.js HANG)
    b.said.stop();
    this.settling.add(b);
    b.socket.stop();
    this.gate.reset();
  }

  tick() {
    const b = this.burst;
    if (!b || this.ended) return;
    if (this.now() - this.lastAudio > CLIENT_SILENT_MS) this.stop("the app sent no audio");
    else if (!b.heard && this.now() - b.opened > NO_WORDS_MS) { this.gate.raise(this.loudest); this.stop("no words"); }
  }

  message(b, m) {
    if (this.ended || (m.type !== "text" && m.type !== "done")) return;
    const settled = b.settled ?? "";
    const final = String((m.type === "done" ? m.text : m.final) ?? "");
    b.settled = final;
    const added = final.startsWith(settled) ? final.slice(settled.length) : "";
    b.unsent = (b.unsent ?? "") + added;
    const interim = m.type === "text" ? String(m.interim ?? "").trim() : "";
    // The first-pass words of what just settled (alt-hearing.js); the settled words stand in when none came.
    if (added.trim()) b.alt = `${b.alt ?? ""} ${firstPass(b.interim, interim) || added.trim()}`;
    b.interim = interim;
    if (b.unsent.trim() || interim) b.heard = true;
    if (m.type === "done" || SENTENCE_END.test(b.unsent.trim())) this.flush(b);
    if (m.type === "text" && b === this.burst) this.result(`${b.unsent}${interim}`.trim(), false);
  }

  /** The burst's settled text not yet sent, as one final segment. `endpoint`: the gate heard 2 s of silence after it
   *  (its burst was stopped) and no newer burst is open, so the speaker has finished: the apps send it without a
   *  pause of their own, which measures the room and can wait out a noisy one (SpeechInput+Pause.swift). */
  flush(b) {
    const text = (b.unsent ?? "").trim(), alt = (b.alt ?? "").trim();
    b.unsent = ""; b.alt = "";
    if (text) this.result(text, true, b !== this.burst && !this.burst && b.why === "trailing silence", differs(text, alt) ? alt : null);
  }

  result(text, final, endpoint = false, alt = null) {
    this.onResult({ type: "result", text, segment: final ? this.segment++ : this.segment, is_final: final, is_eof: false, ...(endpoint && { endpoint: true }), ...(alt && { alt }) });
  }

  closed(b, { code, refused }) {
    const secs = ((this.now() - b.opened) / 1000).toFixed(1);
    // Characters the server settled: 0 on a burst with speech means it sent no words, not that the apps lost them.
    this.log(`voice: Mars Voice burst ${b.id} closed after ${secs} s, ${b.bytes} bytes, ${(b.settled ?? "").length} characters (${b.why ?? "server"}${code ? `, ${code}` : ""})`);
    if (!this.ended) this.flush(b);
    b.said.settle(code ? "" : b.settled); // failed or cut off: what was said is not known
    const wasOpen = b === this.burst;
    if (wasOpen) { this.burst = null; this.gate.reset(); }
    this.settling.delete(b);
    if (this.ended) return;
    // Refused or cut off: the take fails with the apps' words. A burst the server could not transcribe, or one
    // stopped for hearing no words, may have been noise: it ends quietly.
    const quiet = code === "transcription_failed" || code === "closed" || (b.why === "no words" && !refused);
    if (code && !quiet) {
      this.end();
      this.onResult({ type: "error", message: this.words(code) });
      this.close();
      return;
    }
    this.settle();
  }

  /** Ends the take once "Done" came and every burst has settled. */
  settle() {
    if (!this.finishing || this.burst || this.settling.size || this.ended) return;
    this.end();
    this.onResult({ type: "result", text: "", segment: this.segment++, is_final: true, is_eof: true });
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.timer);
    const s = this.stats;
    this.log(`voice: Mars Voice take ${((this.now() - s.started) / 1000).toFixed(1)} s, ${(s.audio / 16000).toFixed(1)} s of audio, ${s.bursts} bursts, ${s.bytes} bytes sent`);
  }
}
