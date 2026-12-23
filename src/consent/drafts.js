// What has been written in each app since the last message or post left it: the guard sees every typed text, so the
// words about to be sent are known without reading the screen. Text for a search box is not part of it.
const FIND = /^(?:cmd|command|ctrl|control|super|meta)\+(?:f|k|l|g)$/i, PASTE = /^(?:cmd|command|ctrl|control|super|meta|shift)\+(?:v|insert)$|^(?:cmd|command)\+shift\+(?:v)$/i;
const HARMLESS = /^(?:(?:shift|alt|option|cmd|command|ctrl|control)\+)*(?:tab|escape|esc|return|enter|kp_enter|left|right|up|down|home|end|page_?up|page_?down|f\d+)$/i;
const SEARCH = /search|搜索|搜尋|查找|find\b/i;
const TTL_MS = 15 * 60_000; // older text belongs to another task

export class Drafts {
  constructor(now = () => Date.now()) { this.now = now; this.apps = new Map(); }

  of(id) {
    let d = this.apps.get(id);
    if (!d || this.now() - d.at > TTL_MS) { d = { texts: [], to: null, searched: null, sure: false, find: false, unknown: false, open: false, at: this.now() }; this.apps.set(id, d); }
    return d;
  }
  /** Where the next text goes, when the engine knows: the chat (sure: seen in its header) or a search box. */
  into(id, { to = null, search = false, sure = false } = {}) {
    const d = this.of(id);
    if (search) { d.find = true; return; }
    d.find = false;
    if (to) { if (d.to !== to) d.texts = []; d.to = to; d.sure = sure; }
  }
  typed(id, text) {
    const d = this.of(id), words = String(text ?? "");
    d.at = this.now();
    if (d.find) { if (words.trim()) { d.searched = words.replace(/[\r\n]+/g, " ").trim(); d.sure = false; } if (/[\r\n]/.test(words)) d.find = false; return; }
    if (!words.trim()) return;
    if (d.open && d.texts.length) d.texts[d.texts.length - 1] += words; else d.texts.push(words);
    d.open = true;
  }
  key(id, spec) {
    const d = this.of(id), k = String(spec ?? "").replace(/\s+/g, "");
    d.open = false;
    if (FIND.test(k)) d.find = true;
    else if (PASTE.test(k)) d.unknown = true; // what was pasted is not known
    else if (/^(?:return|enter|escape|esc|tab)$/i.test(k)) d.find = false;
    else if (!HARMLESS.test(k) && d.texts.length) d.unknown = true; // edited by keys
  }
  clicked(id, label, attach) {
    const d = this.of(id);
    d.open = false; d.find = SEARCH.test(label ?? "");
    if (d.texts.length) d.sure = false; // another chat may be open now
    if (attach) d.unknown = true;
  }
  left(id) { this.apps.delete(id); }
}
