// The other windows of an app a run changed (native DocWindows: `ax` lists an app's other windows, and a click on
// one brings it to the front of the app). The check looked only at what an app shows in front, so a run that wrote
// in two TextEdit documents was judged on the last one alone: "steer-sb is missing" while steer-sb held its line
// (scheduling bench three-in-one, 2026-12-27). Each change is kept with the window it was made in (the title in the
// header of the state after it), and before a verdict the windows the app no longer shows are read by title (text
// only: a screenshot is of the front window) and added to that app's state.
// A click after which the app shows another of its windows chose that window (a row of another document, both
// systems): it is not kept as a window changed, and the state after it is that window as it was before any input.
// Two names of one app ("Word" and "winword.exe") kept two states, and the verdict read the older as the newest.
const HEAD = /^Window: "(.*)", App: /;
export const windowOf = (state) => HEAD.exec(String(state ?? ""))?.[1] ?? null;

export class ChangedWindows {
  constructor() { this.byApp = new Map(); } // lowercased app -> titles of the windows changes were made in

  has(key, title) { return !!this.byApp.get(key)?.has(title); }

  note(key, state) {
    const t = windowOf(state);
    if (!t) return;
    if (!this.byApp.has(key)) this.byApp.set(key, new Set());
    this.byApp.get(key).add(t);
  }

  // states: Verifier.states; look(app, title) -> observe result {state} or null.
  async fill(states, look) {
    await Promise.all([...this.byApp].map(async ([key, titles]) => {
      const s = states.get(key);
      if (!s?.now?.state || s.now.others) return;
      const shown = windowOf(s.now.state), rest = [...titles].filter((t) => t !== shown);
      if (!rest.length) return;
      const seen = await Promise.all(rest.map((t) => Promise.resolve(look(s.app, t)).catch(() => null)));
      const was = (t) => { const b = s.firsts?.get(t)?.state; return b ? `\nThe same window BEFORE the work:\n${String(b).slice(0, 4000)}` : ""; };
      const extra = rest.flatMap((t, i) => (seen[i]?.state
        ? [`Another window of ${s.app} that this run changed, ${JSON.stringify(t)} (text only, no screenshot; ¶ marks a paragraph break):\n${seen[i].state}${was(t)}`]
        : [`Another window of ${s.app} that this run changed, ${JSON.stringify(t)}, could not be read: say it is not checked, not that it is missing.`]));
      s.now = { ...s.now, state: [s.now.state, ...extra].join("\n\n"), others: true };
    }));
  }
}

// A state's BEFORE is of the window its NOW shows. With two documents of one app, the first state read was the other
// document, and the verdict took a line only that one held ("苹果") as removed from the one asked for (rule 13), so a
// run that wrote the right line in the right document ended not done (scheduling bench two-docs, Windows, 2026-12-30).
// A window never seen before the run changed it has no BEFORE.
export const withBefore = (s) => {
  const w = windowOf(s.now?.state), bw = windowOf(s.before?.state);
  return !w || !bw || w === bw ? s : { ...s, before: s.firsts?.get(w) ?? null };
};
