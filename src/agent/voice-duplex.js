// Voice-direct in full duplex (founder 2026-12-31: "用语音模型直接判断这个是不是指令，然后用大脑进行执行和思维，应该是
// 全双工模式"). From the first loud chunk two Mars-Live sessions hear the take at once:
//   - the brain: a realtime planner run (voice-direct.js DirectSession) that listens, plans and calls tools, so it is
//     ready to act the moment the user stops speaking;
//   - the judge: the voice listener (listener.js, judge only) that decides whether the words are for the computer.
// Every tool call of the brain waits for the judge (the run's gate, loop.js exec): an instruction lets them through,
// talk stops the run before any tool ran. Nothing acts on talk; what talk costs is the two sessions' generations.
// A take into a run whose session is open goes to it as before (a barge-in, unjudged).
import { DirectSession } from "./voice-direct.js";
import { Listener } from "./listener.js";
import { liveCredits } from "./live-cost.js";
import { nameHint } from "../voice/names.js";
import { unclearName } from "./heard-name.js";
import { heardContext } from "./kept-apps.js";
import { neverOpened, neverOpenedText } from "../executor/highrisk.js";

export const VERDICT_WAIT_MS = 8000; // after the take ended, no verdict: talk
export const TALK = "the user was not talking to the computer: do nothing and say nothing";

// The judge's words are nothing but "open <a terminal or password manager>": the refusal, else null. The brain hears for
// itself, and with a Temu page on screen it took "打开 Termius" for Temu and acted on that page (ROG 2027-01-01).
const OPEN_ONLY = /^(?:请|請|帮我|幫我|麻烦你?|麻煩你?|please\s+|can you\s+)*(?:打开|打開|启动|啟動|open(?:\s+up)?\s|launch\s|start\s)\s*(.+?)[\s。.!！?？]*$/i;
export function refusedOpen(words) {
  const hit = neverOpened(OPEN_ONLY.exec(String(words ?? "").trim())?.[1]);
  return hit ? neverOpenedText(hit) : null;
}

export class DuplexSession extends DirectSession {
  constructor(opts) {
    super(opts);
    this.permit = new Promise((ok) => { this.allow = ok; });
    this.makeListener = opts.makeListener ?? ((o) => new Listener(o));
  }

  judge(pcm) {
    if (!this.listener) {
      this.t0 = this.now();
      const names = nameHint((this.runs.rt?.apps?.known ?? []).filter((a) => a.running && !a.agent).map((a) => a.name).slice(0, 20));
      this.listener = this.makeListener({ runs: this.runs, ptt: false, hosted: true, names, // no "always meant for the computer" note: judging that is its job
        judgeOnly: (v) => this.verdict(v),
        send: () => {}, onLive: () => {}, onFail: (e) => { this.log(`voice duplex: judge failed (${e.message})`); this.verdict({ name: "failed" }); } });
      this.listener.start().catch((e) => { this.log(`voice duplex: judge did not open (${e.message})`); this.verdict({ name: "failed" }); });
      this.open();
      if (this.run) {
        // What the brain's generations cost, talk or task, for the log (live-cost.js prices them as the relay does).
        this.run.brain.nameNote = names;
        const brain = this.run.brain, before = brain.onUsage, run = this.run;
        let credits = 0, n = 0;
        brain.onUsage = (u, turns) => { const c = liveCredits(u); if (c) { credits += c.credits; n++; } before?.(u, turns); };
        run.closed?.then(() => this.log(`voice duplex: brain ${n} generations, ${+credits.toFixed(3)} credits (run ${run.id})`));
        const prev = this.run.gate;
        this.run.gate = async (name, args, signal) => {
          if (!(await this.permit)) return TALK;
          if (!run.refusal && run.heardOnce && (run.refusal = unclearName([this.words, run.said?.[1]], name, args))) this.log("voice duplex: the hearings name different sites; the brain asks");
          return run.refusal ?? (prev ? prev(name, args, signal) : null);
        };
      }
    }
    this.listener.audio(pcm);
  }

  // A later take into the run is a new request: the refusal was for the one before.
  bind(run, action) { if (action === "steer") Object.assign(run, { refusal: null, heardOnce: false }); return super.bind(run, action); } // the judge heard only the first take

  audio(raw) {
    if (this.listener && !this.decided && !this.ending && raw.length >= 2 && this.run) this.listener.audio(raw); // the judge hears it all
    super.audio(raw);
  }

  verdict(v) {
    if (this.decided) return;
    this.decided = true; this.yes = v.name === "start_task" || v.name === "steer_task";
    clearTimeout(this.verdictTimer);
    const yes = this.yes;
    this.log(`voice duplex: ${yes ? "instruction" : "not for the computer"} (${v.name}) ${this.t0 ? this.now() - this.t0 : "?"} ms after the take began`);
    this.words = yes ? String(v.text ?? "").trim() : "";
    if (this.run) Object.assign(this.run, { refusal: refusedOpen(this.words), heardOnce: true });
    this.allow(yes);
    this.listener?.close();
    if (!yes) { this.run?.stop?.(); this.send({ type: "ignored" }); }
    if (this.finishAfter || (!yes && this.ending)) super.finish(); // talk: nothing more to wait for
  }

  end() {
    if (this.listener && !this.decided) {
      this.listener.end();
      this.verdictTimer = setTimeout(() => this.verdict({ name: "timeout" }), VERDICT_WAIT_MS);
      this.verdictTimer.unref?.();
    }
    super.end();
    if (this.decided && !this.yes) super.finish(); // judged talk while the user still spoke
  }

  // The brain's session did not open in time. The inherited fallback transcribes the audio so far and starts a run of
  // its own, outside the gate: on 1.5 s of a talk take it heard "打开导航去大湾烧烤" and opened an app (2026-12-31).
  // Here the planner gets the judge's words for the whole take, and only after its yes; no words, nothing runs.
  async fallback(run) {
    if (this.fellBack) return;
    this.fellBack = true;
    if (!run.result) run.stop();
    if (!(await this.permit)) return; // verdict() told the app
    if (!this.words) return this.send({ type: "ignored" });
    try {
      const next = this.runs.start(this.words, { context: heardContext(this.context) });
      this.log(`voice duplex: the brain did not open; the planner runs the judge's words as ${next.id}`);
      this.send({ type: "dispatch", action: "start", text: this.words, run_id: next.id });
      this.send({ type: "started", run_id: next.id });
    } catch (e) { this.send({ type: "error", error: e.message, code: "fallback" }); }
  }

  // The take's socket ends only after the verdict: a short take ("打开画图") had its last subtitle before the judge
  // answered, the socket closed, and the closed take counted as talk (2026-12-31).
  finish() { if (this.listener && !this.decided) { this.finishAfter = true; return; } super.finish(); }

  close() { clearTimeout(this.verdictTimer); if (!this.decided) this.verdict({ name: "closed" }); super.close(); }
}
