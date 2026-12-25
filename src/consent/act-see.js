// Finds the control a step aims at, for act.js, with the readings the payment check already made (look.js). Plain
// work must not pay for it: a point click costs an extra look only where the window shows a control that deletes,
// posts or sends, or where something written in a chat waits to be sent.
import { deleteKey, mailApp, SEND_KEYS, webMail } from "./act-apps.js";
import { actKind } from "./act-words.js";
import { itemAt, near } from "./act.js";
import { plainApp } from "./look.js";
import { sameLabel } from "./page.js";
import { key as labelKey } from "./words.js";
const SETTLE_MS = 300; // how long typed keys take to show in the box, at most, before a second read

const CLICKS = /^click/, DRAGS = /^drag/;

export function actSight(x, { acts, looks, reread, liveLabel, toFrame, scope }) {
  // The control under a point, by the elements' own positions; undefined when they are not known.
  async function under(method, app, p, page) {
    if (typeof x.op !== "function") return undefined;
    let at = p;
    if (method !== "clickPoint") {
      const w = await x.windowFrame?.(app), size = x.lastSize?.(app);
      if (!w?.width || !size?.width) return undefined;
      at = [w.x + (p[0] * w.width) / size.width, w.y + (p[1] * w.width) / size.width];
    }
    if (page.acts.length > 24) return undefined;
    const all = await Promise.all(page.acts.map(async (i) => { try { return [i, await x.op("element", { app, index: i.index }, 3000)]; } catch { return null; } }));
    if (all.some((c) => !c || !Number.isFinite(c[1]?.x))) return undefined;
    return all.find(([i, c]) => near(at, c, i.label))?.[0] ?? null;
  }

  async function control(method, app, id, [target, more], page) {
    if (more?.button && more.button !== "left") return { label: "", role: null, page, skip: true };
    if (method === "clickText") return { label: String(target ?? ""), role: "button", page };
    if (Number.isInteger(target)) {
      const item = page?.items.find((i) => i.index === target) ?? null;
      return { label: item ? item.label : await liveLabel(app, target), role: item?.role ?? null, item, index: target, page };
    }
    if (!Array.isArray(target)) return null;
    const plain = plainApp(app), sure = page && !page.thin && (looks.current(id) || plain);
    if (sure && !acts.watches(id, app, page)) return { label: "", role: null, page };
    if (sure && page.acts.length) {
      const hit = await under(method, app, target, page);
      if (hit) return { label: hit.label, role: hit.role, item: hit, index: hit.index, page };
      if (hit === null && !acts.drafts.of(id).texts.length) return { label: "", role: null, page };
    }
    const seen = await looks.ocr(x, app, page?.title);
    if (!seen) return { label: "", role: null, page };
    const at = await toFrame(method, app, target, seen), label = (at && itemAt(seen, at)?.label) || "";
    return { label, role: null, page: { ...seen, url: page?.url ?? "" }, blank: !!at && !label };
  }

  /** {t, act}: the control, and what the step would do when it is a deletion, a post or a message. */
  return async function sight(method, app, id, args, before = null) {
    const [target] = args, clicks = CLICKS.test(method), drags = DRAGS.test(method);
    if (method === "key" ? !(deleteKey(target) || SEND_KEYS.test(String(target).replace(/\s+/g, ""))) : method === "type" ? !/[\r\n]/.test(String(target ?? "")) : !clicks && !drags) return {};
    if (before) await reread(id, app);
    let page = looks.known(id), next = args, t = { page }, end = null, focus = null;
    if (clicks) {
      if (before && Number.isInteger(target)) {
        const same = (page?.items ?? []).filter((i) => i.role === before.role && sameLabel(i.label, before.label)), hit = same.find((i) => i.index === target) ?? (same.length === 1 ? same[0] : null);
        if (!hit) throw new Error("the page changed before this step and its button is no longer there; nothing was sent. Observe the app again.");
        next = [hit.index, args[1]?.captureId ? { ...args[1], captureId: x.lastCaptureId?.(app) ?? undefined } : args[1]];
      }
      t = await control(method, app, id, next, page);
      if (!t || t.skip) return { t };
    } else if (drags) {
      if (!page?.items.some((i) => /trash|废纸篓|廢紙簍|垃圾桶|回收站|recycle bin/i.test(i.label))) return {};
      const seen = await looks.ocr(x, app, page.title), at = seen && await toFrame(method, app, args[1], seen);
      end = at && itemAt(seen, at)?.label;
    } else if (typeof x.typeTarget === "function") { try { focus = await x.typeTarget(app); } catch { focus = null; } }
    const ask = (shot = null) => acts.judge({ id, app, method, target: next[0], end, t, focus, said: scope().said ?? [], shot });
    let act = ask();
    if (!act) return { t };
    const draft = acts.drafts.of(id);
    if (!act.clear) {
      // The facts of the question come from the window as it is now.
      const now = before ? page : await reread(id, app);
      if (now && !now.thin) {
        const same = t.index == null ? null : now.items.filter((i) => i.role === t.role && sameLabel(i.label, t.label)), hit = same && (same.find((i) => i.index === t.index) ?? (same.length === 1 ? same[0] : null));
        if (t.index == null || hit) { t = { ...t, page: now, ...(hit && { index: hit.index, item: hit }) }; if (hit) next = [hit.index, ...next.slice(1)]; }
      }
      const shot = act.kind === "message" && !(draft.to && draft.sure) && !mailApp(app) && !webMail(t.page) && (draft.to || draft.searched) ? await looks.ocr(x, app, t.page?.title) : null;
      act = ask(shot) ?? act;
      // The box held other words than were typed: the last keys may still be landing (Windows delivers typed letters to
      // the window after the helper returns). One more read a moment later; still unlike, the question says it cannot
      // read the words (act.js quoted).
      if ((act.kind === "message" || act.kind === "publish") && act.text == null && !before && draft.texts.length && !draft.unknown && !draft.find) {
        await new Promise((r) => setTimeout(r, SETTLE_MS));
        const again = await reread(id, app);
        if (again && !again.thin) { t = { ...t, page: again }; act = ask(shot) ?? act; }
      }
    }
    const mark = [act.kind, app, act.what, act.count, act.forever, act.to, act.text, labelKey(t.label)].join("|");
    return { t, act: { ...act, method, args: next, label: t.label ?? "", role: t.role ?? null, title: "", mark, said: (t.page?.lines ?? []).join(" ") } };
  };
}
export { actKind };
