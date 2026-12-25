// The live gate's verdict, asked before the take ends (live-gate.js). The apps post every partial text of a voice
// take (POST /agent/early) and deliver the take only after a pause; the gate's judge needs one round trip to the
// account server (about 1.1 s on a warm connection, 2026-12-25), which then adds nothing the user waits for. A partial
// that no newer one replaced for STEADY_MS is judged; the final take reuses that verdict when its words are the same
// (punctuation and spaces aside) and its context (the take held before it) too. Nothing here opens a live session:
// the run still starts only after the verdict says instruction. At most MAX_AHEAD judgements per take.
import { gateModels, judgeLive, gateBrain, warmGate } from "./live-gate.js";
import { agentSettings } from "./settings.js";

const STEADY_MS = 500;
const KEEP_MS = 30_000;
const MAX_AHEAD = 3;

export const sameWords = (a, b) => norm(a) === norm(b);
const norm = (s) => String(s ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

export class GateAhead {
  /** `runs`: the RunManager; `timers` and `now` for tests. */
  constructor(runs, { timers = globalThis, now = Date.now, steadyMs = STEADY_MS } = {}) {
    Object.assign(this, { runs, timers, now, steadyMs });
    this.takes = new Map(); // take -> { timer, asked, verdicts: [{ words, before, promise, at }] }
  }

  /** A partial text of take `take` (POST /agent/early). */
  heard(take, text) {
    warmGate(this.runs);
    const key = String(take ?? "");
    if (!key || !norm(text)) return;
    const t = this.takes.get(key) ?? { asked: 0, verdicts: [] };
    this.takes.set(key, t);
    this.timers.clearTimeout(t.timer);
    if (t.asked >= MAX_AHEAD || t.verdicts.some((v) => sameWords(v.words, text))) return;
    t.timer = this.timers.setTimeout(() => this.ask(t, String(text)), this.steadyMs);
    t.timer?.unref?.();
    this.keep();
  }

  drop(take) { const t = this.takes.get(String(take ?? "")); if (t) this.timers.clearTimeout(t.timer); this.takes.delete(String(take ?? "")); }

  ask(t, words) {
    const runs = this.runs, a = runs.active;
    if (a && !a.result) return; // a run in progress: its takes are not judged (intent-check.js)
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
    let asked = 0, words = 0;
    for (const [key, t] of this.takes) {
      asked += t.verdicts.length;
      words += t.verdicts.filter((x) => sameWords(x.words, text)).length;
      const v = t.verdicts.findLast((x) => sameWords(x.words, text) && (x.before ?? null) === (before ?? null) && now - x.at < KEEP_MS);
      if (v) { this.drop(key); return v.promise; }
    }
    if (asked) this.runs.rt.log?.(`agent live gate: no verdict ahead for the final words (${asked} asked ahead, ${words} with the same words)`);
    return null;
  }

  keep() {
    const now = this.now();
    for (const [key, t] of this.takes) if (t.verdicts.length && now - t.verdicts.at(-1).at > KEEP_MS) this.drop(key);
  }
}
