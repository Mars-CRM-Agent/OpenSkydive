// While a Mars-billed bar session is open or its run is going, the paths that could charge the OpenSkydive account or
// skip the approval gate are off (docs/clients/mars-billing.md): hosted vision grounding, the voice intent check and
// its rewrite, early app opening, and voice (recognition sockets and /voice routes). A realtime planner never runs:
// a Mars task always plans on MarsBrain. Standalone work outside such a session is untouched.
export class MarsGuards {
  // runs: RunManager; bars: BarSessions; rt: runtime
  constructor({ runs, bars, rt }) {
    Object.assign(this, { runs, bars, rt });
    const vision = rt?.engine?.vision;
    if (vision) {
      const fallback = vision.fallback;
      vision.fallback = (...a) => (this.active() ? null : fallback?.(...a) ?? null);
    }
    const intent = runs.intent?.bind(runs);
    if (intent) runs.intent = (text, o) => (this.active() ? Promise.resolve({ instruction: true, reason: "a Mars task: no voice check", by: "mars" }) : intent(text, o));
    const early = runs.early;
    if (early?.heard) {
      const heard = early.heard.bind(early);
      early.heard = (take, text) => (this.active() ? Promise.resolve(null) : heard(take, text));
    }
  }

  /** A Mars bar session is open, or a Mars run is still going. */
  active() {
    const run = this.runs.active;
    if (run?.mars && !run.result) return true;
    for (const s of this.bars.sessions.values()) if (s.mars && !s.marsEnded && s.state !== "hidden") return true;
    return false;
  }

  /** Voice routes and audio sockets are refused during a Mars task (recognition would use the OpenSkydive account). */
  // Mars Voice (cloud dictation on the OpenSkydive account) and realtime audio; on-device recognition stays available.
  voiceBlocked(pathname, query = new URLSearchParams()) {
    if (!this.active()) return false;
    return pathname === "/agent/audio" || (pathname.startsWith("/voice/") && query.get("model") === "mars");
  }
}
