// What a deletion takes away and where a message goes, read from the window's accessibility text or OCR. As in
// page.js, what is spoken must be read reliably: a name or a count that is missing or ambiguous is null.
import { actKind, ASKS, FOREVER, plain } from "./act-words.js";
import { isPassive } from "./page.js";
import { key, norm } from "./words.js";

const QUOTED = /[“"「『‘']([^”"」』’']{1,120})[”"」』’']/;
const COUNTED = /(\d{1,5})\s*(?:个|個|项|項|条|條|张|張|封|份|篇|件)|\b(\d{1,5})\s+(?:selected\s+)?(?:items?|files?|photos?|messages?|conversations?|notes?|emails?|documents?|folders?|records?|videos?|images?|rows?)\b/i;
const THINGS = /^(?:it|this|these|that|them|all|item|items|selected|selection|这个?|這個?|此|该|該|所选|所選|选中|選中|项目?|項目?|内容|內容|now|forever|permanently|永久)$/i;
const ACTS = new Set(["row", "cell", "list item", "tree item", "data item", "group", "container", "link", "tab", "document"]);

export const countIn = (s) => { const m = COUNTED.exec(String(s ?? "")); return m ? Number(m[1] ?? m[2]) : null; };
const clean = (s) => { const v = norm(s).replace(/^(?:the|this|your|my) (?=\S)/i, "").replace(/[?？。.!！]+$/, "").trim(); return v && v.length <= 80 && !THINGS.test(v) ? v : null; };

/** What the label itself names: "删除“a.txt”", "Delete repository". Null for a bare "Delete". quoted: only a name in quotes. */
export function namedIn(label, quoted = false) {
  const s = norm(label), q = QUOTED.exec(s);
  if (q) return clean(q[1]);
  if (quoted) return null;
  const m = /^(?:确认|確認|确定|確定|永久|彻底|立即)?(?:删除|刪除|清空|移除|注销|註銷|解散|抹掉)(.+)$/.exec(s) ?? /^(?:yes,? |confirm |permanently )?(?:delete|erase|remove|empty|clear)\s+(.+)$/i.exec(s);
  return m && !countIn(m[1]) ? clean(m[1]) : null;
}

/** The dialog that asks about a deletion on this page: {text, what, count, forever}, or null. */
export function dialogOf(page) {
  const i = (page?.lines ?? []).findIndex((l) => l.length <= 240 && ASKS.test(l));
  if (i < 0) return null;
  const text = page.lines[i], rest = page.lines.slice(i, i + 4).filter((l) => l.length <= 240).join(" ");
  const m = /(?:删除|刪除|移除|清空|抹掉|注销|解散)\s*(.{1,80}?)\s*(?:吗|嗎|么|[?？])/.exec(text) ?? /\b(?:delete|erase|remove|trash|clear|empty)\s+(.{1,80}?)\s*(?:\?|？|from\b|permanently|$)/i.exec(text);
  const count = countIn(text), q = QUOTED.exec(text);
  return { text, what: q ? clean(q[1]) : m && !countIn(m[1]) ? clean(m[1]) : null, count, forever: FOREVER.test(rest) };
}

// Rows printed "(selected)". A window's side list has its own selected row, so the last list with a selection counts.
function selection(page) {
  const lists = new Map();
  const items = page?.items ?? [], up = [];
  for (const i of items) {
    if (i.depth == null) return [];
    while (up.length && up.at(-1).depth >= i.depth) up.pop();
    const parent = up.at(-1);
    up.push(i);
    if (!i.selected || !["row", "list item", "tree item", "data item", "cell", "image", "group", "text", "container"].includes(i.role ?? "row")) continue;
    if (parent?.selected) continue; // the cells of a selected row
    const k = parent?.index ?? -1;
    if (!lists.has(k)) lists.set(k, []);
    lists.get(k).push(nameOf(items, items.indexOf(i)));
  }
  return [...lists.values()].at(-1) ?? [];
}

// The first words in an item or below it that are not a button.
function nameOf(items, at) {
  const own = items[at];
  if (own.label && !actKind(own.label)) return clean(own.label);
  for (let i = at + 1; i < items.length && items[i].depth > own.depth; i++) {
    const t = items[i];
    if ((t.role === "text" || t.role === "heading" || t.role === "text field" || t.role === "link" || t.role === "image") && (t.value || t.label) && !actKind(t.label)) return clean(t.value || t.label);
  }
  return null;
}

// The row or card a button stands in, when that holds one thing and not the whole page.
function rowOf(page, index) {
  const items = page?.items ?? [], at = items.findIndex((i) => i.index === index);
  if (at < 0 || items[at].depth == null) return null;
  let depth = items[at].depth;
  for (let i = at - 1, up = 0; i >= 0 && up < 3; i--) {
    if (items[i].depth >= depth) continue;
    depth = items[i].depth; up++;
    if (!ACTS.has(items[i].role)) return null; // the window itself, a toolbar, a list of many
    let end = i + 1, acts = 0;
    while (end < items.length && items[end].depth > depth) { if (["delete", "remove"].includes(actKind(items[end].label))) acts++; end++; }
    if (acts > 1 || end - i > 24) return null; // several things, each with its own button
    const name = nameOf(items, i);
    if (name) return name;
  }
  return null;
}

/** Everything the question about a deletion says: {what, count, forever}. picked: what was last clicked in the app. */
export function deletionOf({ page, label, index, picked = null, byKey = false }) {
  const dialog = dialogOf(page), chosen = selection(page), forever = FOREVER.test(label) || !!dialog?.forever;
  const count = countIn(label) ?? dialog?.count ?? (chosen.length > 1 ? chosen.length : null);
  // A name in quotes first, then the row the button stands in, then what the label says ("删除仓库"), then the selection.
  const what = namedIn(label, true) ?? dialog?.what ?? (byKey ? null : rowOf(page, index)) ?? namedIn(label) ?? (chosen.length ? chosen[0] : null) ?? picked;
  return { what: what ?? null, count, forever, dialog: !!dialog };
}

const TO = /^(?:to|recipients?|收件人|收件者|发送给|傳送給|发给)\s*[:：]?$/i, COPY = /^(?:cc|bcc|cc\/bcc|抄送|密送|副本|密件副本)\s*[:：]?$/i;
const FIELD = /field|edit|text area|combo box/;
const split = (s) => norm(s).split(/[,;，；、]\s*/).map((v) => v.trim()).filter(Boolean);
/** Who a mail goes to: every name in To, Cc and Bcc; null when the window does not say. */
export function mailTo(page) {
  const items = page?.items ?? [], read = (re) => items.flatMap((i, n) => {
    if (!re.test(i.label.replace(/\s*(?:field|字段|栏位)$/i, ""))) return [];
    if (i.value) return split(i.value);
    const next = items[n + 1];
    return FIELD.test(i.role ?? "") || !next ? [] : split(FIELD.test(next.role ?? "") ? next.value : TO.test(next.label) || COPY.test(next.label) ? "" : next.value || next.label);
  });
  const to = read(TO);
  return to.length ? [...new Set([...to, ...read(COPY)])] : null;
}

/** The text in the page's one filled writing box, when the guard did not see it being typed. */
export function boxText(page) {
  const full = (page?.items ?? []).filter((i) => /^(?:text area|edit)$/.test(i.role ?? "") && i.value && i.value.length < 4000);
  return full.length === 1 ? full[0].value : null;
}

/** The name stands in the header of the open chat: at the top of the window's right part, by OCR. */
export function headerShows(shot, name) {
  const want = key(name);
  return !!want && !!shot?.width && shot.items.some((i) => i.box && i.box.y < shot.height * 0.16 && i.box.x > shot.width * 0.2 && key(i.label.replace(/\s*[（(]\d+[)）]\s*$/, "")) === want);
}

export const canAct = (item) => item && !item.disabled && !isPassive(item) && item.role !== "heading";
/** Rows, messages and headlines are content: only a bare verb in one of them is a control. */
export const isContent = (item) => ["row", "cell", "list item", "text", "group", "container", "image"].includes(item?.role) && plain(item.label).length > (/\p{Script=Han}/u.test(item.label) ? 5 : 14);
