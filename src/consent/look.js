// Reads a window for the payment check without disturbing the caller. A new accessibility read renumbers the
// elements the caller is about to use, and a capture moves the pixel space its coordinates are in; so a check reads
// the text of the last observation when that is current, else on-device OCR with the capture state put back.
import { fromAx, fromOcr } from "./page.js";

const FRESH_MS = 1500; // a page may still be loading when it is read: an older reading is checked again
const MAPS = ["sizes", "scales", "windows", "blanks"];

// Apps in which nothing is bought: their pages are judged by the last reading alone, so plain work costs no extra
// capture. A payment button in one of them is still asked about.
const PLAIN = /^(?:com\.apple\.(?:notes|textedit|calculator|finder|iwork\.(?:pages|numbers|keynote)|pages|numbers|keynote|reminders|ical|preview|photos|dt\.xcode|quicktimeplayerx|stickies|freeform|mail|shortcuts|voicememos|fontbook|dictionary|activitymonitor)|com\.microsoft\.(?:word|excel|powerpoint|onenote\.mac|outlook|vscode)|com\.lemon\.lvpro|notes|textedit|calculator|finder|pages|numbers|keynote|reminders|calendar|preview|photos|xcode|microsoft (?:word|excel|powerpoint|outlook)|visual studio code|剪映|备忘录|文本编辑|计算器|访达|提醒事项|日历|预览|照片|notepad|mspaint|paint|calc|calculatorapp|explorer|winword|excel|powerpnt|outlook|code|wordpad|记事本|画图)$/;
export const plainApp = (app) => PLAIN.test(String(app ?? "").trim().toLowerCase().split(/[\\/]/).pop().replace(/\.(?:app|exe)$/, ""));

export class Looks {
  constructor(now = () => Date.now()) { this.now = now; this.last = new Map(); this.shots = new Map(); } // app -> {page, text, at, dirty, moved}

  /** A caller read the app: its text is what that caller's indices mean. */
  read(app, text) { this.last.set(app, { page: fromAx(text), text, at: this.now(), dirty: false, moved: false }); }
  /** Input went in: what was read may no longer hold. */
  touched(app) { this.shots.delete(app); const s = this.last.get(app); if (s) s.dirty = true; }
  known(app) { return this.last.get(app)?.page ?? null; }
  current(app) { const s = this.last.get(app); return !!s && !s.dirty && this.now() - s.at <= FRESH_MS; }
  // This check read the app itself and the elements were renumbered: indices from before are void.
  moved(app) { return this.last.get(app)?.moved === true; }

  /** A read made by the check itself: raw is the executor's own ax. Null when the app cannot be read. */
  async reread(app, raw) {
    let text;
    try { text = await raw(app); } catch { return null; }
    const was = this.last.get(app);
    this.last.set(app, { page: fromAx(text), text, at: this.now(), dirty: false, moved: was ? was.moved || was.text !== text : false });
    return this.known(app);
  }

  /** The window by OCR, in its own pixels; null when the executor has none. */
  async ocr(x, app, title) {
    if (typeof x.screenText !== "function") return null;
    const had = this.shots.get(app);
    if (had && this.now() - had.at < 250) return had.page; // the payment check and the one after it look once
    const kept = MAPS.map((k) => (x[k] instanceof Map ? [x[k], x[k].has(app), x[k].get(app)] : null)).filter(Boolean);
    try {
      const page = fromOcr(await x.screenText(app), { title });
      this.shots.set(app, { page, at: this.now() });
      return page;
    } catch { return null; } finally {
      for (const [m, had, v] of kept) { if (had) m.set(app, v); else m.delete(app); }
    }
  }
}
