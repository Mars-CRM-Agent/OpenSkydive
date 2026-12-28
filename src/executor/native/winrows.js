// Windows: the other windows of an app's kind (the helper's `windows`, front first, with titles) as rows after
// its AX text, one element index each past the dump's own. A click on a row makes that window the one reads and
// input go to (the run's window binding, bind.js) without bringing it forward: the macOS helper lists them and
// raises one within its app (native DocWindows). Two Word documents were open and the run typed into whichever
// was in front, the wrong one (scheduling bench, ROG two-apps, 2026-12-26); it had no way to see or pick another.
const LAST = /^\t*(\d+) /gm;

export class WindowRows {
  constructor() { this.rows = new Map(); this.picked = new Map(); } // app -> Map(index -> {window, pid, title}); app -> window picked

  // The dump with a row per other titled window; reply: the `ax` reply (`text`, `bound`, `windows`).
  add(app, reply) {
    const text = String(reply?.text ?? ""), bound = reply?.bound?.window;
    const others = (Array.isArray(reply?.windows) ? reply.windows : []).filter((w) => w?.window !== bound && w?.title);
    this.rows.delete(app);
    if (!others.length) return text;
    let next = Math.max(-1, ...[...text.matchAll(LAST)].map((m) => Number(m[1]))) + 1;
    const map = new Map(), lines = others.map((w) => {
      map.set(next, { window: w.window, pid: w.pid, title: w.title });
      return `${next++} standard window ${w.title}, Help: another window of ${app}, behind the one above; a click makes it the window reads and input go to, without bringing ${app} forward, Secondary Actions: Raise`;
    });
    this.rows.set(app, map);
    return `${text}\n${lines.join("\n")}`;
  }

  // A click on a row: that window gets the run's binding. The click's answer, or null when target is no row.
  pick(bindings, app, target) {
    const row = typeof target === "number" || /^\d+$/.test(String(target)) ? this.rows.get(app)?.get(Number(target)) : null;
    if (!row) return null;
    bindings.learn(app, { bound: row }); this.picked.set(app, row.window);
    return `ok: reads and input now go to the window "${row.title}"`;
  }

  // The window picked on a row while the run is still bound to it (a voice task brings that one up, stage.js), else null.
  chosen(bindings, app) { const w = this.picked.get(app); return w != null && bindings.bound(app)?.window === w ? w : null; }
}

// NativeExecutor.ax: the helper's `ax`, with the other windows on Windows; a window read by title changes nothing kept.
export async function axRead(x, app, full, window) {
  if (window) return (await x.op("ax", { app, full, window })).text;
  const r = await x.op("ax", { app, full });
  if (x.winRows) r.text = x.winRows.add(app, r);
  x.dumps.set(app, r.text);
  if (r.capture_id) x.captureIds.set(app, r.capture_id);
  return r.text;
}
