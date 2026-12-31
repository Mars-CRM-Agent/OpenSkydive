// The live gate for voice-direct (founder 2026-12-26: "语音输入先用 Ember 做简单判断，确认是有效输入再开启 Mars-Live，
// 避免浪费额度"). A direct take that would open a new realtime session (Mars-Live, Gemini Live, Doubao) is first
// heard by a recognizer and judged by the same small chat model as the text route's live gate (live-gate.js: the
// account's Ember, then Flare; else the user's own chat model). Only a "yes" opens the session, which then hears
// the whole take from its first word (the audio is kept meanwhile). A "no" opens nothing and bills no live time.
//   - Every take that would open a session is judged, push-to-talk included: in this mode a key press opens a
//     session billed per generation, and the check costs about 1/200 of one Mars-Live answer (PR #267 bench).
//     A take spoken into a run whose session is already open is not judged (audio.js does the same for a realtime
//     planner): it bills no new session, and a "stop" must not wait.
//   - Clear short commands ("打开计算器", "停") pass without a model (intent-local.js quickVerdict); before the take
//     ends only with at least MIN_AHEAD_CHARS characters, so a pause after "打开" opens nothing.
//   - The take is judged ahead, as on the text route (gate-ahead.js): a partial that held still STEADY_MS is asked
//     while the user may still speak; the final words reuse that verdict when they are the same words.
//   - Recognizer: Mars Voice elsewhere; in mainland China only a voice model on this computer (never a Google
//     recognizer). With none there, nothing can be judged and the take is refused with a message (no session).
//   - No judge model at all (signed out, no chat model of one's own): the take passes, as on the text route.
import { gateModels, gateBrain, judgeLive } from "./live-gate.js";
import { agentSettings } from "./settings.js";
import { quickVerdict } from "./intent-local.js";
import { openHearer } from "./voice-direct-fallback.js";

export const STEADY_MS = 500;
export const MIN_AHEAD_CHARS = 4;
// Ahead of the take's end, words are judged only once the speaker has been quiet this long (gate-ahead.js uses the
// same pause): a comma's pause left "打开窗户透透气" steady, and 11 of 24 talk takes opening like a command opened a
// session on such a half sentence that the whole one would not have (2026-12-31).
export const QUIET_MS = 700;
const MAX_ASKS = 3;
const FINAL_WAIT_MS = 4000; // the recognizer's last words after the take ended
// Once the take ended, a final the recognizer sends after that end, unchanged this long, is the take's words: its
// end-of-stream came about 1.4 s after the end of speech on the test PC, the longest part of the check (2026-12-31).
export const SETTLE_MS = 350;
// One clause, with no break inside it: only such words may pass without a model. The local rule passed
// "Open your mind a little, that's all I'm saying" and "Search me, I have no idea where he went" (2026-12-31).
export const oneClause = (s) => !/[，,。.!?！？；;：:]\s*\S/u.test(String(s ?? "").trim());
const norm = (s) => String(s ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

export class DirectGate {
  /**
   * runs: the RunManager; provider: the realtime provider the take would open; onPartial(text): a subtitle;
 * onYes(verdict): a verdict asked ahead said "instruction" while those are still the take's words (open the session).
   * deps (tests): hear(opts) -> {feed, done, close}; judge(models, text, context) -> verdict; models() -> list.
   */
  constructor({ runs, provider, mainland, voice, log = () => {}, onPartial = () => {}, onYes = () => {}, lastLoud = () => 0, now = Date.now, deps = {}, timers = globalThis }) {
    Object.assign(this, { runs, provider, mainland, voice, log, onPartial, onYes, lastLoud, now, timers });
    this.hear = deps.hear ?? openHearer;
    this.judge = deps.judge ?? ((m, t, c) => judgeLive(m, t, c, { build: runs.brains?.gate ?? gateBrain, log }));
    this.models = deps.models ?? (() => gateModels(runs.rt, provider, agentSettings(runs.rt), runs.reach) ?? []);
    this.finals = []; this.partial = ""; this.asks = []; this.ended = false;
    this.t0 = Date.now();
  }

  /** Opens the recognizer; resolves false when nothing here may hear the take (mainland China with no local model). */
  async start() {
    try {
      this.stream = await this.hear({ voice: this.voice, mainland: this.mainland, account: this.runs.rt?.account, log: this.log, onResult: (x) => this.result(x) });
      for (const f of this.pending ?? []) this.stream.feed(f);
      this.pending = null;
      return true;
    } catch (e) { this.error = e; this.log(`voice direct gate: no recognizer (${e.message})`); return false; }
  }

  /** Float32 audio of the take. */
  feed(f) { if (this.stream) this.stream.feed(f); else (this.pending ??= []).push(f); }

  result(x) {
    if (x.type === "error") return this.over?.();
    if (x.text) {
      if (x.is_final) { this.finals.push(x.text); this.partial = ""; } else this.partial = x.text;
      this.lastResult = this.now();
      if (x.is_final) this.lastFinal = this.lastResult;
      this.onPartial(this.text());
      this.steady();
    }
    if (x.is_eof) this.over?.();
  }

  text() { return (this.finals.join("") + this.partial).trim(); }

  steady() {
    this.timers.clearTimeout(this.timer);
    if (this.ended) return;
    const words = this.text();
    const wait = (ms) => {
      this.timer = this.timers.setTimeout(() => {
        if (this.ended || this.text() !== words) return;
        const quiet = this.now() - this.lastLoud();
        if (quiet < QUIET_MS) return wait(QUIET_MS - quiet); // still speaking: a pause inside a sentence is not its end
        this.ask(words);
      }, ms);
      this.timer?.unref?.();
    };
    wait(STEADY_MS);
  }

  // One verdict per distinct words: a model call, or none for a clear short command.
  ask(words) {
    if (!norm(words)) return null;
    const had = this.asks.find((a) => norm(a.words) === norm(words));
    if (had) return had.promise;
    if (this.asks.length >= MAX_ASKS) return null;
    // Ahead of the take's end a bare verb ("打开", heard while the user paused) is no request yet: a clear command passes
    // without a model only once it has an object (measured 2026-12-31: sessions opened on the partial "打开").
    const quick = (this.ended || norm(words).length >= MIN_AHEAD_CHARS) && oneClause(words) && quickVerdict(words);
    const models = quick ? [] : this.models();
    const promise = quick ? Promise.resolve(quick)
      : !models.length ? Promise.resolve({ instruction: true, reason: "no model to judge with", by: "none" })
      : this.judge(models, words, { running: null, lastAnswer: null, before: null });
    this.asks.push({ words, promise });
    promise.then((v) => { if (v.instruction && !this.ended && norm(this.text()) === norm(words)) this.onYes(v); }, () => {});
    return promise;
  }

  /** The take ended: the verdict for its final words ({instruction, by, words}). */
  async end() {
    this.ended = true;
    this.timers.clearTimeout(this.timer);
    if (this.error) throw this.error;
    const over = new Promise((ok) => { this.over = ok; });
    const endAt = this.now();
    this.stream?.done();
    const now = this.text();
    if (norm(now)) this.ask(now); // asked while the recognizer finishes: the same final words reuse this answer
    const settled = new Promise((ok) => {
      const check = () => {
        // A final the recognizer sent after the take ended: it has heard the end (a final from before may be half).
        if (this.finals.length && !this.partial && this.lastFinal >= endAt && this.now() - this.lastResult >= SETTLE_MS) return ok();
        this.settleTimer = this.timers.setTimeout(check, 50);
      };
      check();
    });
    await Promise.race([over, settled, new Promise((ok) => this.timers.setTimeout(ok, FINAL_WAIT_MS))]);
    this.timers.clearTimeout(this.settleTimer);
    this.stream?.close?.();
    const words = this.text();
    if (!norm(words)) return { instruction: false, by: "empty", words };
    const v = await (this.ask(words) ?? this.asks.at(-1).promise);
    this.log(`voice direct gate: ${v.instruction ? "instruction" : "ignored"} by ${v.by}${v.gate?.model ? ` (${v.gate.model})` : ""} ${Date.now() - this.t0}ms after the take began`);
    return { ...v, words };
  }

  close() { this.timers.clearTimeout(this.timer); this.timers.clearTimeout(this.settleTimer); this.stream?.close?.(); }
}
