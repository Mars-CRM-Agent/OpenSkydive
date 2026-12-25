// Which steps delete something, post in public or send a message to somebody, decided before the step goes out
// (docs/action-consent.md). guard.js calls it after its payment check, for the same inputs, and asks through the same
// gate. The control's name, its key and the app decide; a model's own description of its step never counts.
import { aiPage, chat, deleteKey, editorApp, FILES, listApp, mailApp, SEND_KEYS, webChat, webMail } from "./act-apps.js";
import { boxText, canAct, countIn, deletionOf, dialogOf, headerShows, isContent, mailTo, namedIn } from "./act-facts.js";
import { actKind, CART, FOREVER, isYes, plain } from "./act-words.js";
import { saidClearly } from "./clear.js";
import { Drafts, pageKey } from "./drafts.js";
import { itemAt } from "./page.js";
import { key as labelKey } from "./words.js";

const WEB_EDITOR = /docs\.google\.com|figma\.com\/(?:design|file|board|slides)|- google (?:docs|sheets|slides|文档|表格|幻灯片)|腾讯文档|石墨文档|canva\.com\/design|notion\.so/i;
const WRITING = /发布|發佈|投稿|创作|創作|写文章|撰写|编辑|編輯|\b(?:compose|create|new (?:post|article|story|release|video)|upload|editor|draft)\b/i;
const TRASH = /^(?:废纸篓|廢紙簍|垃圾桶|回收站|資源回收筒|trash|bin|recycle bin)$/i;
const TEXT_FOCUS = /text|field|edit|combo|编辑|編輯|文本|文字|document|文档/i;
const CONFIRM_MS = 30_000; // a "Delete?" dialog that follows the step the user agreed to
const KEYED = new Set(["key", "type"]);

// Text typed in this very step belongs to what was typed just before it.
const all = (d, extra) => (!extra ? d.texts : d.open && d.texts.length ? [...d.texts.slice(0, -1), d.texts.at(-1) + extra] : [...d.texts, extra]);

export class Acts {
  constructor({ now = () => Date.now() } = {}) { this.now = now; this.drafts = new Drafts(now); this.agreed = new Map(); this.picked = new Map(); }

  /** The step went out: what it wrote, chose or finished. */
  sent(id, method, [target], t, done) {
    const d = this.drafts;
    if (done?.kind === "message" || done?.kind === "publish") return d.left(id);
    if (done?.confirms) { done.confirms.used = true; return; }
    if (done?.kind === "delete") { this.agreed.set(id, { ...done, at: this.now() }); return; }
    if (method === "type") return d.typed(id, target, pageKey(t?.page));
    if (method === "key") return d.key(id, target);
    if (/^click/.test(method) && t) { d.clicked(id, t.label, actKind(t.label) === "attach"); if (t.label && !actKind(t.label)) this.picked.set(id, t.label); }
  }

  /** Could this app and page need a closer look at a point click? */
  watches(id, app, page) {
    if (!page) return false;
    if (page.acts == null) page.acts = page.items.filter((i) => canAct(i) && i.index != null && (actKind(i.label) || (isYes(i.label) && dialogOf(page))));
    return page.acts.length > 0 || (!!chat(app) && this.drafts.of(id).texts.length > 0);
  }

  /**
   * t: {label, role, index, page, item, point, blank} for a click, {page} for a key. focus: the helper's typetarget.
   * Null when the step is none of the three; else the facts of the question, `clear` when the user's words settle it.
   */
  judge({ id, app, method, target, end = null, t, focus = null, said = [], shot = null }) {
    const page = t?.page ?? null, draft = this.drafts.of(id, pageKey(page));
    if (KEYED.has(method)) return this.byKey({ id, app, method, target, page, draft, focus, said, shot });
    if (/^drag/.test(method)) return end && TRASH.test(plain(end)) ? this.deletion({ id, app, page, label: "", byKey: true }) : null;
    const item = t.item ?? { role: t.role, label: t.label };
    if (!canAct(item) || isContent({ ...item, label: t.label })) return null;
    let kind = actKind(t.label);
    const dialog = !kind && isYes(t.label) ? dialogOf(page) : null;
    if (dialog) kind = "delete";
    // The send button of a chat or mail app often has no name.
    if (!kind && !plain(t.label) && (t.blank || item.role === "button") && (chat(app) || mailApp(app)) && draft.texts.length && !draft.find) kind = "send";
    if (kind === "remove") kind = this.light(page) ? null : "delete";
    if (kind === "delete") {
      if (page && CART.test(`${page.title} ${page.url}`) && !FILES.test(t.label)) return null;
      const editing = editorApp(app) || WEB_EDITOR.test(`${page?.url} ${page?.title}`);
      if (editing && !/trash|bin\b|废纸篓|回收站|垃圾桶|廢紙簍/i.test(t.label) && !FILES.test(`${t.label} ${dialog?.text ?? ""}`) && !FOREVER.test(dialog?.text ?? "")) return null;
      return this.deletion({ id, app, page, label: t.label, index: t.index });
    }
    if (kind === "send") return aiPage(app, page) ? null : this.message({ app, page, draft, said, shot });
    if (kind === "publish") return this.post({ app, page, draft, label: t.label });
    if (kind === "opener" && !chat(app) && !mailApp(app) && !webMail(page) && !aiPage(app, page) && item.role !== "tab") {
      const written = (draft.texts.length && !draft.find) || boxText(page);
      if (written || (item.role === "button" && WRITING.test(`${page?.title} ${page?.lines?.slice(0, 6).join(" ")}`) && /^(?:发布|發佈|發布|发表|發表|投稿|post)$/.test(plain(t.label)))) return this.post({ app, page, draft, label: t.label });
    }
    return null;
  }

  // "Remove" on a page of carts, tags or filters takes nothing of the user's away.
  light(page) { return !!page && (CART.test(`${page.title} ${page.url}`) || /标签管理|筛选|篩選|\b(?:filters?|tags?)\b/i.test(page.title)); }

  byKey({ id, app, method, target, page, draft, focus, said, shot }) {
    const text = focus ? focus.found !== false && (focus.focused_role ? TEXT_FOCUS.test(focus.focused_role) : TEXT_FOCUS.test(focus.role ?? "")) : null;
    const del = method === "key" ? deleteKey(target) : null;
    if (del) {
      if (editorApp(app) || text === true || WEB_EDITOR.test(`${page?.url} ${page?.title}`)) return null;
      const chosen = !!page?.items.some((i) => i.selected);
      if (!(listApp(app) ? true : chosen && text === false)) return null;
      if (del.plain && listApp(app) && draft.open && text === null) return null; // still typing
      return this.deletion({ id, app, page, label: "", byKey: true, forever: !!del.forever });
    }
    const enter = method === "key" ? SEND_KEYS.test(String(target).replace(/\s+/g, "")) : /[\r\n]/.test(String(target ?? ""));
    if (!enter || draft.find || aiPage(app, page)) return null;
    const command = method === "key" && /[+]/.test(target), typed = method === "type" ? String(target).split(/[\r\n]/)[0] : "";
    const written = draft.texts.length > 0 || !!typed.trim() || draft.unknown, extra = typed.trim() ? typed : "";
    if (chat(app)) {
      if (focus && (focus.found === false || focus.multiline === false)) return null; // a search box, or a list
      return written ? this.message({ app, page, draft, said, shot, extra }) : null;
    }
    if (mailApp(app) || webMail(page)) return command && written ? this.message({ app, page, draft, said, shot, extra, mail: true }) : null;
    if (webChat(page)) return written ? this.message({ app, page, draft, said, shot, extra }) : null;
    // Cmd+Return in a page that shows a button for it posts what was written.
    const button = command && written ? page?.items.find((i) => canAct(i) && ["publish", "opener", "send"].includes(actKind(i.label))) : null;
    if (!button) return null;
    return actKind(button.label) === "send" ? this.message({ app, page, draft, said, shot, extra }) : this.post({ app, page, draft, label: button.label, extra });
  }

  deletion({ id, app, page, label, index = null, byKey = false, forever = false }) {
    const f = deletionOf({ page, label, index, byKey, picked: this.picked.get(id) ?? null });
    f.forever ||= forever;
    const was = this.agreed.get(id);
    // The dialog about the same thing: agreed already, unless it names another, another number, or "forever" for the first time.
    const same = was && this.now() - was.at < CONFIRM_MS && f.dialog && !was.used && (!f.what || !was.what || labelKey(f.what) === labelKey(was.what) || labelKey(page.lines.join(" ")).includes(labelKey(was.what)))
      && (f.count == null || f.count === (was.count ?? 1)) && (!f.forever || was.forever);
    if (same) return { kind: "delete", ...f, clear: true, confirms: was, app };
    return { kind: "delete", ...f, app, action: "delete", why: byKey ? "a delete key" : "a delete control" };
  }

  message({ app, page, draft, said, shot, extra = "", mail = mailApp(app) || webMail(page) }) {
    const texts = all(draft, extra), names = mail ? mailTo(page) : null;
    let to = null, sure = false;
    if (mail) { to = names?.join(", ") ?? null; sure = !!names; } else if (draft.to && draft.sure) { to = draft.to; sure = true; } else {
      const name = [draft.to, draft.searched].find((n) => n && (headerShows(shot, n) || (page && labelKey(page.title) === labelKey(n))));
      if (name) { to = name; sure = true; }
    }
    // What a mail's own To field was given is the recipient, not the message.
    const contents = mail && names ? texts.filter((v) => !names.some((n) => labelKey(n).includes(labelKey(v)) || labelKey(v).includes(labelKey(n)))) : texts;
    const text = draft.unknown ? null : quoted(contents.join(" ").trim(), page, extra);
    const clear = sure && !draft.unknown && contents.length > 0 && (mail ? names : [to]).every((n) => saidClearly({ said, to: n, contents }));
    return { kind: "message", to, text, clear, app, action: "send", why: clear ? "the user said who and what" : !said.length ? "the caller shows no words of the user" : "not said by the user" };
  }

  post({ app, page, draft, label, extra = "" }) {
    const text = draft.unknown || draft.find ? null : quoted(all(draft, extra).join(" ").trim(), page, extra);
    return { kind: "publish", text, app, action: "publish", why: `a publish control`, named: namedIn(label), count: countIn(label) };
  }
}

/**
 * The words a question quotes: what was typed, else the one text box on the screen. When both are known and the box
 * holds something else (keys lost on the way, a part read while it still filled in), neither is the whole of what goes
 * out: null, so the question says it cannot be read and asks the user to check the screen. extra: typed by this very
 * step, so not in the box yet.
 */
export function quoted(typed, page, extra = "") {
  const box = boxText(page), flat = (s) => String(s).replace(/\s+/g, " ").trim();
  if (!typed) return box;
  const shown = extra && typed.endsWith(extra) ? typed.slice(0, -extra.length) : typed;
  return box == null || flat(box) === flat(shown) ? typed : null;
}

/** The point is on this element: `centre` is in screen points, as wide as its name. */
export const near = (p, centre, label) => Math.abs(p[1] - centre.y) <= 16 && Math.abs(p[0] - centre.x) <= Math.max(24, [...String(label)].length * 5 + 24);
export { itemAt };
