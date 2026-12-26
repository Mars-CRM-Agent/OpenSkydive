// What an app's window shows, as far as a payment is concerned: is it a checkout page, how much, to whom.
// Two sources give the same shape: the accessibility text of the last read (fromAx) and on-device OCR of the
// window (fromOcr), used when that text may be out of date or holds nothing (WeChat, canvases). Reading is
// strict where the answer is spoken: an amount or a payee that is missing or ambiguous is null, never guessed.
import { parseAxLine } from "../executor/axframe.js";
import { amounts, CHECKOUT_WORDS, key, labelKind, norm, RECURRING, TITLE, TOTALS, URL_PAY } from "./words.js";

const LINE = /^\s*(\d+)\s+(.*)$/;
// macOS prints an AXTextArea as "text entry area"; one name for it from here on.
const ALIAS = { "text entry area": "text area" };
// Longest first, as roles are printed ("menu button", "radio button", "text field").
const ROLES = ["pop up button", "pop-up button", "menu button", "radio button", "close button", "minimize button", "zoom button", "full screen button", "disclosure triangle", "check box", "checkbox", "combo box", "search text field", "secure text field", "text field", "text entry area", "text area", "edit", "tab item", "list item", "tree item", "data item", "menu item", "menu bar", "menu", "hyperlink", "link", "button", "switch", "slider", "heading", "image", "text", "tab", "row", "cell", "group", "container", "html content", "document"];
// Controls a click only selects, opens or focuses. Anything else at an index can act.
const PASSIVE = new Set(["radio button", "close button", "minimize button", "zoom button", "full screen button", "disclosure triangle", "check box", "checkbox", "combo box", "search text field", "secure text field", "text field", "text area", "edit", "tab item", "tab", "menu bar", "menu", "pop up button", "pop-up button", "slider", "switch"]);

const labelOf = (rest, role) => {
  const p = parseAxLine(`0 ${rest}`);
  if (p.text) return norm(p.text);
  // A nameless element prints its attributes right after the role: they are not its name.
  const bare = rest.slice(role ? role.length : 0).replace(/^\s*\([^)]*\)/, "").replace(/^\s*(?:ID|Help|Secondary Actions|URL): .*$/, "").split(/, (?:Description|ID|Value|Help|Secondary Actions|URL):? /)[0];
  return norm(bare.replace(/^\s*(?:Description|Value): /, "").split(", ID: ")[0]);
};

// A button without a name: its tooltip, else an identifier that says what it does.
const hintOf = (rest) => norm(/(?:^|, |\s)Help: (.*?)(?:, (?:Secondary Actions|ID|URL): |$)/.exec(rest)?.[1]) || (/(?:^|, |\s)ID: ([\w.:-]*)/.exec(rest)?.[1] ?? "").match(/(?:^|[^a-z])(send|delete|trash)(?:[^a-z]|button|$)/i)?.[1]?.toLowerCase() || "";

/** One element of an accessibility dump: {index, role, depth, selected, label, value, disabled}. */
export function axItems(dump) {
  const out = [];
  for (const raw of String(dump ?? "").split("\n")) {
    const m = LINE.exec(raw);
    if (!m) continue;
    if (m[2] === "menu bar") break; // the app's menus name payments nobody is making
    const said = ROLES.find((r) => m[2] === r || m[2].startsWith(`${r} `) || m[2].startsWith(`${r},`)) ?? null, role = ALIAS[said] ?? said;
    const line = role === said ? m[2] : role + m[2].slice(said.length);
    const value = norm(/(?:^|, |\s)Value: (.*?)(?:, (?:Help|ID|Secondary Actions|Description): |$)/.exec(line)?.[1]);
    out.push({ index: Number(m[1]), role, depth: /^\s*/.exec(raw)[0].length, selected: /^[^"]*\((?:[^()]*, )?selected[,)]/.test(line), label: labelOf(line, role) || hintOf(line), value, disabled: /\(disabled\)|\bdisabled\b/i.test(line.split(", ID:")[0]) });
  }
  return out;
}

export const isPassive = (item) => PASSIVE.has(item?.role);

export function fromAx(dump) {
  const items = axItems(dump);
  const title = norm(/^Window: "(.*?)"(?:, App:|\.|$)/m.exec(String(dump ?? ""))?.[1] ?? items.find((i) => i.role === "html content")?.label);
  const url = items.map((i) => (/(?:field|edit|combo box)$/.test(i.role ?? "") ? i.value || i.label : "")).find((v) => /^(?:https?:\/\/)?(?:(?:[\w-]+\.)+[a-z]{2,}|localhost|\d{1,3}(?:\.\d{1,3}){3})(?:[:/?#]|$)|^(?:https?|file):\/\//i.test(v)) ?? "";
  const lines = items.flatMap((i) => [i.label, i.value]).filter(Boolean);
  return finish({ source: "ax", title, url, items, lines, thin: lines.length < 6 });
}

/** shot: {text: [{text, x, y, width, height, confidence}], width} in frame pixels. */
export function fromOcr(shot, { title = "" } = {}) {
  const boxes = (shot?.text ?? []).filter((t) => (t.confidence ?? 1) >= 0.4 && norm(t.text));
  // Reading order, one row at a time: "合计" at the left and "¥99" at the right are neighbours.
  const rows = [...boxes].sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2));
  const sorted = [];
  for (const b of rows) {
    const row = sorted.at(-1), mid = b.y + b.height / 2;
    if (row && Math.abs(mid - row.mid) < Math.max(b.height, 8) * 0.6) row.list.push(b); else sorted.push({ mid, list: [b] });
  }
  const ordered = sorted.flatMap((r) => r.list.sort((a, b) => a.x - b.x));
  const items = ordered.map((b) => ({ index: null, role: null, label: norm(b.text), value: "", box: b }));
  return finish({ source: "ocr", title: norm(title), url: "", items, lines: items.map((i) => i.label), thin: items.length === 0, width: shot?.width, height: shot?.height });
}

function finish(p) {
  p.amountsSeen = p.lines.some((l) => amounts(l).length > 0);
  const acts = p.items.filter((i) => !isPassive(i) && !i.disabled && (p.source === "ocr" || i.role !== "text"));
  p.hasPay = acts.some((i) => labelKind(i.label) === "pay");
  p.hasBare = acts.some((i) => labelKind(i.label) === "bare");
  const words = CHECKOUT_WORDS.filter((re) => p.lines.some((l) => l.length <= 80 && re.test(l))).length;
  const named = TITLE.test(p.title) || URL_PAY.test(p.url);
  p.recurring = p.lines.some((l) => RECURRING.test(l));
  // A pay button with a price or a payment word; a page named so with a price; or two payment words with a price.
  p.checkout = (p.hasPay && (p.amountsSeen || named || words > 0)) || (named && (p.amountsSeen || words > 1)) || (words > 1 && p.amountsSeen);
  return p;
}

const same = (list) => list.length > 0 && list.every((a) => a.value === list[0].value && a.currency === list[0].currency);

/** The amount this step pays: on the button itself, else the page's one total. Null when unclear. */
export function amountOf(page, label) {
  const own = amounts(label);
  if (own.length) return same(own) ? own[0] : null;
  for (const re of TOTALS) {
    const found = [];
    page.lines.forEach((line, i) => {
      if (line.length > 80 || !re.test(line)) return;
      const here = amounts(line.slice(line.search(re)));
      const next = here.length ? here : amounts(page.lines[i + 1]);
      if (next.length === 1) found.push(next[0]); else if (next.length > 1) found.push({ value: NaN });
    });
    if (found.length) return same(found) ? found[0] : null;
  }
  const all = page.lines.flatMap(amounts);
  return same(all) ? all[0] : null;
}

const PAYEE = /^(?:收款方|收款人|收款商户|收款商戶|商户名称|商戶名稱|商户|商戶|商家|付款给|付款給|支付给|支付給|转账给|轉帳給|payee|recipient|merchant|pay(?:ing)? to|paid to|to)\s*(?:[:：]\s*(.*)|)$/i;
const PAYEE_INLINE = /^(?:向|付款给|付款給|支付给|支付給|转账给|轉帳給|pay(?:ing)? to )\s*(.{2,40}?)(?:付款|支付|转账|轉帳)?$/i;

/** Who gets the money, when exactly one name is labelled as the payee; else null. */
export function payeeOf(page) {
  const names = new Set();
  page.lines.forEach((line, i) => {
    const m = PAYEE.exec(line);
    const v = m ? norm(m[1] || page.lines[i + 1]) : norm(PAYEE_INLINE.exec(line)?.[1]);
    if (v && v.length >= 2 && v.length <= 40 && !amounts(v).length && !PAYEE.test(v) && ["other", "unknown"].includes(labelKind(v)) && !/[\n<>{}]|https?:/.test(v)) names.add(v);
  });
  return names.size === 1 ? [...names][0] : null;
}

/** The text at a point of the OCR frame, or null: the box under it, else the nearest within a button's padding. */
export function itemAt(page, [x, y]) {
  let best = null;
  for (const i of page.items) {
    const b = i.box;
    if (!b) continue;
    const dx = Math.max(b.x - x, 0, x - (b.x + b.width)), dy = Math.max(b.y - y, 0, y - (b.y + b.height));
    if (dy > b.height * 1.1 || dx > Math.max(b.width * 0.8, b.height * 5)) continue;
    const d = Math.hypot(dx, dy * 2);
    if (!best || d < best.d) best = { d, item: i };
  }
  return best?.item ?? null;
}

export const sameLabel = (a, b) => key(a) === key(b);
