// The other windows of an app a run changed (native DocWindows: `ax` lists an app's other windows, and a click on
// one brings it to the front of the app). The check looked only at what an app shows in front, so a run that wrote
// in two TextEdit documents was judged on the last one alone: "steer-sb is missing" while steer-sb held its line
// (scheduling bench three-in-one, 2026-12-27). Each change is kept with the window it was made in (the title in the
// header of the state after it), and before a verdict the windows the app no longer shows are read by title (text
// only: a screenshot is of the front window) and added to that app's state.
const HEAD = /^Window: "(.*)", App: /;
export const windowOf = (state) => HEAD.exec(String(state ?? ""))?.[1] ?? null;

export class ChangedWindows {
  constructor() { this.byApp = new Map(); } // lowercased app -> titles of the windows changes were made in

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
      const extra = rest.flatMap((t, i) => (seen[i]?.state
        ? [`Another window of ${s.app} that this run changed, ${JSON.stringify(t)} (text only, no screenshot; ¶ marks a paragraph break):\n${seen[i].state}`]
        : [`Another window of ${s.app} that this run changed, ${JSON.stringify(t)}, could not be read: say it is not checked, not that it is missing.`]));
      s.now = { ...s.now, state: [s.now.state, ...extra].join("\n\n"), others: true };
    }));
  }
}
