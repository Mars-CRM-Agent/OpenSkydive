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

export const VERDICT_WAIT_MS = 8000; // after the take ended, no verdict: talk
export const TALK = "the user was not talking to the computer: do nothing and say nothing";

export class DuplexSession extends DirectSession {
  constructor(opts) {
    super(opts);
    this.permit = new Promise((ok) => { this.allow = ok; });
    this.makeListener = opts.makeListener ?? ((o) => new Listener(o));
  }

  judge(pcm) {
    if (!this.listener) {
      this.t0 = this.now();
      this.listener = this.makeListener({ runs: this.runs, ptt: true, hosted: true, judgeOnly: (v) => this.verdict(v),
        send: () => {}, onLive: () => {}, onFail: (e) => { this.log(`voice duplex: judge failed (${e.message})`); this.verdict({ name: "failed" }); } });
      this.listener.start().catch((e) => { this.log(`voice duplex: judge did not open (${e.message})`); this.verdict({ name: "failed" }); });
      this.open();
      if (this.run) {
        // What the brain's generations cost, talk or task, for the log (live-cost.js prices them as the relay does).
        const brain = this.run.brain, before = brain.onUsage, run = this.run;
        let credits = 0, n = 0;
        brain.onUsage = (u, turns) => { const c = liveCredits(u); if (c) { credits += c.credits; n++; } before?.(u, turns); };
        run.closed?.then(() => this.log(`voice duplex: brain ${n} generations, ${+credits.toFixed(3)} credits (run ${run.id})`));
        const prev = this.run.gate;
        this.run.gate = async (name, args, signal) => ((await this.permit) ? (prev ? prev(name, args, signal) : null) : TALK);
      }
    }
    this.listener.audio(pcm);
  }

  audio(raw) {
    if (this.listener && !this.decided && !this.ending && raw.length >= 2 && this.run) this.listener.audio(raw); // the judge hears it all
    super.audio(raw);
  }

  verdict(v) {
    if (this.decided) return;
    this.decided = true;
    clearTimeout(this.verdictTimer);
    const yes = v.name === "start_task" || v.name === "steer_task";
    this.log(`voice duplex: ${yes ? "instruction" : "not for the computer"} (${v.name}) ${this.t0 ? this.now() - this.t0 : "?"} ms after the take began`);
    this.allow(yes);
    this.listener?.close();
    if (!yes) { this.run?.stop?.(); this.send({ type: "ignored" }); }
    if (this.finishAfter) super.finish();
  }

  end() {
    if (this.listener && !this.decided) {
      this.listener.end();
      this.verdictTimer = setTimeout(() => this.verdict({ name: "timeout" }), VERDICT_WAIT_MS);
      this.verdictTimer.unref?.();
    }
    super.end();
  }

  // The take's socket ends only after the verdict: a short take ("打开画图") had its last subtitle before the judge
  // answered, the socket closed, and the closed take counted as talk (2026-12-31).
  finish() { if (this.listener && !this.decided) { this.finishAfter = true; return; } super.finish(); }

  close() { clearTimeout(this.verdictTimer); if (!this.decided) this.verdict({ name: "closed" }); super.close(); }
}
