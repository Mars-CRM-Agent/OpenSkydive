// What has been written in each app since the last message or post left it: the guard sees every typed text, so the
// words about to be sent are known without reading the screen. Text for a search box is not part of it.
const FIND = /^(?:cmd|command|ctrl|control|super|meta)\+(?:f|k|l|g)$/i, PASTE = /^(?:cmd|command|ctrl|control|super|meta|shift)\+(?:v|insert)$|^(?:cmd|command)\+shift\+(?:v)$/i;
const HARMLESS = /^(?:(?:shift|alt|option|cmd|command|ctrl|control)\+)*(?:tab|escape|esc|return|enter|kp_enter|left|right|up|down|home|end|page_?up|page_?down|f\d+)$/i;
const ALL = /^(?:cmd|command|ctrl|control|super|meta)\+a$/i, ERASE = /^(?:backspace|delete|del)$/i;
const SEARCH = /search|搜索|搜尋|查找|find\b/i;
const TTL_MS = 15 * 60_000; // older text belongs to another task

/** The page a text was written on: its address without the part after #, else its window title. */
export const pageKey = (page) => String(page?.url ?? "").replace(/#.*$/, "") || String(page?.title ?? "");

export class Drafts {
  constructor(now = () => Date.now()) { this.now = now; this.apps = new Map(); }

  /**
   * where: the page now in front; text written on another page of the same app is not on this one. typing: the text
   * goes on from the last one with nothing between (open), so it is the same box whatever page name came with it: typing
   * moves no page, and the engine types long text in 12-letter chunks while a later read can rename the page (a window
   * title that settles), which used to drop "See you Frid" and keep "ay".
   */
  of(id, where = "", typing = false) {
    let d = this.apps.get(id);
    const moved = d && where && d.where && where !== d.where && !(typing && d.open);
    if (!d || moved || this.now() - d.at > TTL_MS) { d = { texts: [], to: null, searched: null, sure: false, find: false, unknown: false, open: false, all: false, at: this.now(), where: where || null }; this.apps.set(id, d); }
    return d;
  }
  /** Where the next text goes, when the engine knows: the chat (sure: seen in its header) or a search box. */
  into(id, { to = null, search = false, sure = false } = {}) {
    const d = this.of(id);
    if (search) { d.find = true; return; }
    d.find = false;
    if (to) { if (d.to !== to) d.texts = []; d.to = to; d.sure = sure; }
  }
  typed(id, text, where = "") {
    const d = this.of(id, where, true), words = String(text ?? "");
    d.at = this.now(); if (where) d.where = where;
    if (d.find) { if (words.trim()) { d.searched = words.replace(/[\r\n]+/g, " ").trim(); d.sure = false; } if (/[\r\n]/.test(words)) d.find = false; return; }
    if (!words.trim()) return;
    // Typing over a select-all replaces whatever the box held.
    if (d.all) { d.texts = []; d.unknown = false; d.open = false; d.all = false; }
    if (d.open && d.texts.length) d.texts[d.texts.length - 1] += words; else d.texts.push(words);
    d.open = true;
  }
  key(id, spec) {
    const d = this.of(id), k = String(spec ?? "").replace(/\s+/g, "");
    d.open = false;
    if (ALL.test(k)) { d.all = true; return; }
    if (d.all && ERASE.test(k)) { d.texts = []; d.unknown = false; d.all = false; return; } // the box is empty now
    d.all = false;
    if (FIND.test(k)) d.find = true;
    else if (PASTE.test(k)) d.unknown = true; // what was pasted is not known
    else if (/^(?:return|enter|escape|esc|tab)$/i.test(k)) d.find = false;
    else if (!HARMLESS.test(k) && d.texts.length) d.unknown = true; // edited by keys
  }
  clicked(id, label, attach) {
    const d = this.of(id);
    d.open = false; d.all = false; d.find = SEARCH.test(label ?? "");
    if (d.texts.length) d.sure = false; // another chat may be open now
    if (attach) d.unknown = true;
  }
  /** A step on the text was tried and refused (a declined send): what is typed next does not go on from it. */
  closed(id) { const d = this.apps.get(id); if (d) d.open = false; }
  left(id) { this.apps.delete(id); }
}
