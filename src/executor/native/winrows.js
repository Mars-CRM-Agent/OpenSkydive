// Windows: the other windows of an app's kind (the helper's `windows`, front first, with titles) as rows after
// its AX text, one element index each past the dump's own. A click on a row makes that window the one reads and
// input go to (the run's window binding, bind.js) without bringing it forward: the macOS helper lists them and
// raises one within its app (native DocWindows). Two Word documents were open and the run typed into whichever
// was in front, the wrong one (scheduling bench, ROG two-apps, 2026-12-26); it had no way to see or pick another.
const LAST = /^\t*(\d+) /gm;
// Document editors, by the name a run gives (WINWORD.EXE, Word, "Microsoft Word"): the apps whose windows are documents,
// where a task's words belong in one of them. A browser's or File Explorer's windows are not guarded.
const DOCS = new Set(["word", "winword", "excel", "powerpoint", "powerpnt", "notepad", "wordpad", "textedit", "pages", "numbers", "keynote"]);
const docApp = (app) => DOCS.has(String(app ?? "").trim().toLowerCase().replace(/\s*\(.*\)$/, "").split(/[\\/]/).pop().replace(/\.(?:exe|app)$/, "").replace(/^microsoft\s+/, "").split(".").pop());

export class WindowRows {
  // app -> Map(index -> {window, pid, title}); app -> every titled window of its kind; run + app -> the window it picked
  constructor() { this.rows = new Map(); this.all = new Map(); this.picked = new Map(); }

  // The dump with a row per other titled window; reply: the `ax` reply (`text`, `bound`, `windows`).
  add(app, reply) {
    const text = String(reply?.text ?? ""), bound = reply?.bound?.window;
    const others = (Array.isArray(reply?.windows) ? reply.windows : []).filter((w) => w?.window !== bound && w?.title);
    this.rows.delete(app);
    this.all.set(app, (Array.isArray(reply?.windows) ? reply.windows : []).filter((w) => w?.title).map((w) => ({ window: w.window, title: w.title })));
    if (!others.length) return text;
    let next = Math.max(-1, ...[...text.matchAll(LAST)].map((m) => Number(m[1]))) + 1;
    const map = new Map(), lines = [];
    // A document editor also lists the window input goes to now, so a run can choose it before typing (guard).
    const here = docApp(app) && reply.windows.find((w) => w?.window === bound && w?.title);
    if (here) {
      map.set(next, { window: here.window, pid: here.pid, title: here.title });
      lines.push(`${next++} standard window ${here.title}, Help: the window of ${app} shown above, where reads and input go now; a click chooses it for typing and keys`);
    }
    for (const w of others) {
      map.set(next, { window: w.window, pid: w.pid, title: w.title });
      lines.push(`${next++} standard window ${w.title}, Help: another window of ${app}, behind the one above; a click makes it the window reads and input go to, without bringing ${app} forward, Secondary Actions: Raise`);
    }
    this.rows.set(app, map);
    return `${text}\n${lines.join("\n")}`;
  }

  // A click on a row: that window gets the run's binding. The click's answer, or null when target is no row.
  pick(bindings, app, target) {
    const row = typeof target === "number" || /^\d+$/.test(String(target)) ? this.rows.get(app)?.get(Number(target)) : null;
    if (!row) return null;
    bindings.learn(app, { bound: row }); this.choose(bindings, app, row.window);
    return `ok: reads and input now go to the window "${row.title}"`;
  }

  // The window picked on a row while the run is still bound to it (a voice task brings that one up, stage.js), else null.
  chosen(bindings, app) { const w = this.picked.get(bindings.key?.(app) ?? app); return w != null && bindings.bound(app)?.window === w ? w : null; }

  // A window the run chose itself, on a row it clicked.
  choose(bindings, app, window) { this.picked.set(bindings.key?.(app) ?? app, window); }

  // Before typing or a key press: with several windows of the app open, input goes only into one the run chose. Input
  // into whichever was in front put a task's words into another task's document, and the run reported done
  // (scheduling bench three-in-one, Windows, 2026-12-30). Throws a refusal naming where input would go and the rows.
  guard(bindings, app, done = "sent") {
    const all = this.all.get(app);
    if (!docApp(app) || !all || all.length < 2 || this.chosen(bindings, app) != null) return;
    const cur = bindings.bound(app)?.window, here = all.find((w) => w.window === cur)?.title ?? all[0].title;
    const rows = [...(this.rows.get(app) ?? [])], mine = rows.find(([, r]) => r.window === cur)?.[0];
    const others = rows.filter(([, r]) => r.window !== cur).map(([i, r]) => `${i} "${r.title}"`).join(", ");
    throw new Error(`nothing was ${done}: ${app} has ${all.length} windows open and this task has not chosen one, so input would go into "${here}". ` +
      `Click the row of the window this task works in (${mine != null ? `${mine} "${here}", ` : ""}${others}; observe ${app} to list them), then send the input again.`);
  }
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
