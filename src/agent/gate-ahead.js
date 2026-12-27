// The live gate's verdict, asked before the take ends (live-gate.js). The apps post every partial text of a voice
// take (POST /agent/early) and deliver the take only after a pause; the gate's judge needs one round trip to the
// account server (about 1.1 s on a warm connection, 2026-12-25), which then adds nothing the user waits for. A partial
// that no newer one replaced for STEADY_MS is judged; the final take reuses that verdict when its words are the same
// (punctuation and spaces aside) and its context (the take held before it) too. Nothing here opens a live session:
// the run still starts only after the verdict says instruction. At most MAX_AHEAD judgements per take.
// Each ask is billed, so (ledger, 2026-12-25: two asks per take) none is spent on words that will not be the take's:
// - while the Mars Voice stream still carries speech (`loud`), a partial is not asked: recognition often pauses on
//   a first word ("打开", "open") while the speaker goes on; it is asked once the audio has been quiet QUIET_MS;
// - once the final take is checked (`take`), nothing more is asked for it: pending asks are cancelled and its words,
//   posted again as a partial, are not asked;
// - a lead an early action already acted on, alone, passes without a judge (intent-check.js), so it is not asked.
//   Only an action already started counts: one still waiting for its partial to hold still is asked (one ask
//   spent), and one whose open then fails leaves the final take judged without a head start (Mac run 2026-12-25:
//   4 and 2 of 10 takes). Neither changes a verdict.
import { gateModels, judgeLive, gateBrain, warmGate } from "./live-gate.js";
import { agentSettings } from "./settings.js";
import { beyondLead } from "./early.js";
import { quickCommand } from "./intent-local.js";
import { isDirect } from "./direct.js";
import { unknownApp } from "./intent-check.js";

const STEADY_MS = 500;
const KEEP_MS = 30_000;
const MAX_AHEAD = 3;
const QUIET_MS = 700;

export const sameWords = (a, b) => norm(a) === norm(b);
const norm = (s) => String(s ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

export class GateAhead {
  /** `runs`: the RunManager; `timers` and `now` for tests. */
  constructor(runs, { timers = globalThis, now = Date.now, steadyMs = STEADY_MS, quietMs = QUIET_MS } = {}) {
    Object.assign(this, { runs, timers, now, steadyMs, quietMs });
    this.spoke = 0; // the last loud frame of a voice stream (voice/routes.js); 0: no stream (system speech)
    this.settled = null; // { words, at }: the last final take checked
    this.takes = new Map(); // take -> { timer, asked, verdicts: [{ words, before, promise, at }] }
  }

  /** A partial text of take `take` (POST /agent/early). */
  heard(take, text) {
    warmGate(this.runs);
    const key = String(take ?? "");
    if (!key || !norm(text)) return;
    if (this.settled && sameWords(this.settled.words, text) && this.now() - this.settled.at < KEEP_MS) return; // the take came already
    const t = this.takes.get(key) ?? { asked: 0, verdicts: [] };
    this.takes.set(key, t);
    this.timers.clearTimeout(t.timer);
    if (t.asked >= MAX_AHEAD || t.verdicts.some((v) => sameWords(v.words, text))) return;
    this.wait(t, String(text), this.steadyMs);
    this.keep();
  }

  /** A loud frame on a voice stream: the speaker is still talking. */
  loud() { this.spoke = this.now(); }

  wait(t, words, ms) {
    t.timer = this.timers.setTimeout(() => {
      const quiet = this.now() - this.spoke;
      if (this.spoke && quiet < this.quietMs) return this.wait(t, words, this.quietMs - quiet); // speech goes on
      this.ask(t, words);
    }, ms);
    t.timer?.unref?.();
  }

  drop(take) { const t = this.takes.get(String(take ?? "")); if (t) this.timers.clearTimeout(t.timer); this.takes.delete(String(take ?? "")); }

  ask(t, words) {
    const runs = this.runs, a = runs.active;
    if (a && !a.result) return; // a run in progress: its takes are judged when they end, not ahead
    const early = runs.early?.matching?.(words);
    if (early && !beyondLead(words, early.said)) return; // the opened lead alone passes unjudged
    if (quickCommand(words) && !unknownApp(runs, words, true)) return; // a whole request starts without a judge (intent-local.js)
    if (isDirect(runs, words)) return; // so does an app's name (intent-check.js)
    let models;
    try {
      const settings = agentSettings(runs.rt);
      models = gateModels(runs.rt, runs.provider(undefined, settings), settings, runs.reach);
    } catch { return; }
    if (!models?.length) return;
    t.asked++;
    runs.rt.log?.(`agent live gate: asked ahead, #${t.asked} for this take`);
    const h = runs.heldTake.held, before = h && this.now() - h.at <= runs.heldTake.windowMs ? h.text : null; // not taken: the final take takes it
    const context = { running: null, lastAnswer: a?.result?.text ?? runs.memory.load().at(-1)?.answer ?? null, before };
    const promise = judgeLive(models, words, context, { build: runs.brains.gate ?? gateBrain, log: (s) => runs.rt.log?.(s) }).catch(() => null);
    t.verdicts.push({ words, before, promise, at: this.now() });
  }

  /** The verdict asked ahead for these final words with this held take, or null. */
  take(text, before) {
    const now = this.now();
    let asked = 0, words = 0, found = null;
    for (const t of this.takes.values()) {
      this.timers.clearTimeout(t.timer);
      asked += t.verdicts.length;
      words += t.verdicts.filter((x) => sameWords(x.words, text)).length;
      found ??= t.verdicts.findLast((x) => sameWords(x.words, text) && (x.before ?? null) === (before ?? null) && now - x.at < KEEP_MS);
    }
    this.takes.clear(); // the take is in: nothing more is asked for it
    this.settled = { words: text, at: now };
    if (!found && asked) this.runs.rt.log?.(`agent live gate: no verdict ahead for the final words (${asked} asked ahead, ${words} with the same words)`);
    return found?.promise ?? null;
  }

  /** The final take `text` was checked without the gate (a run in progress, push-to-talk): ask nothing more. */
  settle(text) { this.take(text, undefined); }

  keep() {
    const now = this.now();
    for (const [key, t] of this.takes) if (t.verdicts.length && now - t.verdicts.at(-1).at > KEEP_MS) this.drop(key);
  }
}
