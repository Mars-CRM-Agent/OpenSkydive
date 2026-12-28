// The check in front of every input an executor sends (docs/payment-consent.md): payments here, and deletions, public posts and messages in act.js. It wraps the input methods
// and the helper's own input requests, as guard.js does for high-risk apps, so every way in passes it: act and its
// batches, coordinate clicks, keys, typed line breaks, drags, the built-in planners, live models, delegated and MCP
// agents, repeats. The foreground route (frontplan.js) and Shortcuts call `checkStep` / `checkNamed` themselves.
// The words on the page decide, never what a model says about its step. A step that may pay waits for gate.js; after
// the user agrees, the window is read again and only the same button, amount, payee and page goes through.
import { AsyncLocalStorage } from "node:async_hooks";
import { Acts } from "./act.js";
import { actSight } from "./act-see.js";
import { actQuestion } from "./act-text.js";
import { actKind } from "./act-words.js";
import { PaymentDeclined, consentScope } from "./gate.js";
import { Looks, plainApp } from "./look.js";
import { amountOf, isPassive, itemAt, payeeOf, sameLabel } from "./page.js";
import { langOf, question } from "./phrase.js";
import { actionOf, key as labelKey, labelKind } from "./words.js";
import { chatApp } from "../chatguard.js";
import { guardedApp } from "../keyguard.js";

const METHODS = ["click", "clickPoint", "clickText", "key", "type", "drag", "dragPoints", "strokes", "scroll", "drawFront"];
const OPS = { click: (a) => [a.target, {}], key: (a) => [a.key], type: (a) => [a.text], drag: (a) => [a.from, a.to] };
const ENTER = /^(?:.*\+)?(?:return|enter|kp_enter|space)$/i, MNEMONIC = /^alt\+[a-z0-9]$/i;
const OWN = /^(?:fun\.brezza\.openskydive(?:\..*)?|openskydive(?:native)?(?:\.app|\.exe)?|.*[\\/]openskydive(?:\.app|\.exe))$/i;
const SLIDE = /(?:滑动|滑動|拖动|拖動|右滑).{0,8}(?:支付|付款|转账|轉帳|确认|確認)|(?:slide|swipe|drag) to (?:pay|buy|confirm|purchase|send|transfer)/i;
const ROUNDS = 3; // a payment that keeps changing while the user is asked is given up

const TOKEN = /^\s*c\d+:(\d+)\s*$/; // an element named with its capture ("c7:17")
const inside = new AsyncLocalStorage(); // within a checked step: the calls it makes are part of it

/** Would this page and target pay? {pay, why}. role null: a point or a key, not an element. */
export function judge({ label, role = null, page }) {
  const kind = labelKind(label), out = (pay, why = kind) => ({ pay: !!pay, why });
  if (isPassive({ role })) return out(false, "a field or a choice");
  const still = role === "text" || role === "heading"; // plain text is a target only where a page of payment is open
  if (kind === "pay") return out(still ? page?.checkout || page?.amountsSeen : true);
  if (kind === "safe") return out(false);
  if (kind === "sub") return out(page?.checkout || (page?.recurring && page?.amountsSeen));
  if (!page?.checkout) return out(false);
  if (kind === "bare" || kind === "generic") return out(true, `${kind} on a checkout page`);
  if (kind === "method") return out(role === "button", "a wallet's own button");
  // Not sure what it does, on a checkout page: treated as a payment. Links and rows that say something else are not.
  return out(kind === "unknown" || role === "button" || role === "image" || role === null, "unclear on a checkout page");
}

export function consentInputs(x, gate, { log = () => {} } = {}) {
  if (!gate || x.consent) return x;
  x.consent = gate;
  const looks = new Looks();
  const raw = typeof x.ax === "function" ? x.ax : null;
  // One app under its name, bundle id or path is one window: readings are kept by process.
  const idOf = async (app) => { try { return String((await x.laneKey?.(app)) ?? app).toLowerCase(); } catch { return String(app).toLowerCase(); } };
  if (raw) x.ax = async function consentRead(app, ...rest) { const t = await raw.call(this, app, ...rest); if (!inside.getStore() && typeof t === "string") looks.read(await idOf(app), t); return t; };
  const reread = (id, app) => (raw ? looks.reread(id, () => inside.run(true, () => raw.call(x, app))) : null);
  const liveLabel = async (app, index) => { try { return (await x.op?.("element", { app, index }, 3000))?.label ?? ""; } catch { return ""; } };

  // The point in the pixels of the OCR frame. Clicks are in the caller's last frame; clickPoint is in screen points.
  const toFrame = async (method, app, p, page) => {
    if (method === "clickPoint" || method === "dragPoints") {
      const w = await x.windowFrame?.(app);
      return w?.width ? [((p[0] - w.x) * page.width) / w.width, ((p[1] - w.y) * page.width) / w.width] : null;
    }
    const size = x.lastSize?.(app);
    return size?.width && page.width ? [(p[0] * page.width) / size.width, (p[1] * page.width) / size.width] : p;
  };

  const acts = new Acts(), sight = actSight(x, { acts, looks, reread, liveLabel, toFrame, scope: consentScope });
  // The engine says which chat or search box the next text goes into (chatguard.js).
  x.draftInto = async (app, where) => { if (where) acts.drafts.into(await idOf(app), where); };

  // What the step aims at and the page it is on, or null when it cannot pay.
  async function see(method, app, id, [target, more]) {
    const enter = method === "key" ? ENTER.test(target) || MNEMONIC.test(target) : method === "type" && /[\r\n]/.test(String(target ?? ""));
    if ((method === "key" || method === "type") && !enter) return null;
    if (method === "click" && more?.button && more.button !== "left") return null;
    const drags = /^(?:drag|dragPoints|strokes)$/.test(method);
    const point = drags ? (method === "strokes" ? target?.[0]?.[0] : target) : Array.isArray(target) ? target : null;
    const index = Number.isInteger(target) && method === "click" ? target : null;
    // Nobody has read this app yet, so no indices exist that a reading could disturb.
    const known = looks.known(id) ?? (plainApp(app) ? null : await reread(id, app)), fresh = looks.current(id), plain = plainApp(app);
    const item = index == null ? null : known?.items.find((i) => i.index === index) ?? null;
    let page = known, label = item?.label ?? (method === "clickText" ? String(target ?? "") : index != null ? await liveLabel(app, index) : "");
    if (index != null || method === "clickText") {
      const kind = labelKind(label);
      // "OK" and the like depend on the page, so an older reading of it is checked against the screen.
      if (!fresh && !plain && !isPassive(item) && ["bare", "generic", "unknown", "sub"].includes(kind)) page = pick(known, await looks.ocr(x, app, known?.title), fresh);
      return { index, label, role: item?.role ?? (method === "clickText" ? "button" : null), page };
    }
    if (plain && !known?.hasPay && !known?.checkout) return null;
    if (fresh && !known.thin && !known.hasPay && !known.hasBare && !known.checkout) return null;
    const seen = await looks.ocr(x, app, known?.title);
    page = pick(known, seen, fresh);
    if (!page) return null;
    if (enter && (chatApp(app) || guardedApp(app)) && !page.hasPay) return null; // Return sends a message there
    if (drags && !page.lines.some((l) => SLIDE.test(l))) return null;
    if (point && seen) { const at = await toFrame(method, app, point, seen); label = (at && itemAt(seen, at)?.label) || ""; }
    // A key acts on what has the focus, which is not known: the page's own payment button names the step.
    if (enter || drags) label = page.items.find((i) => labelKind(i.label) === "pay")?.label ?? page.lines.find((l) => SLIDE.test(l)) ?? "";
    return { point, label, role: null, page, enter, drags };
  }
  // Out-of-date text still counts when it shows a checkout page and OCR has nothing to say.
  const pick = (known, seen, fresh) => (!seen || seen.thin ? known : fresh && known?.checkout ? known : seen.checkout || !fresh ? { ...seen, recurring: seen.recurring || !!(fresh && known?.recurring) } : known);

  // Whether the step may pay, and if so everything the question and the later comparison need. `before`: what the
  // user agreed to; the window is read again first and the same button is looked up in it.
  async function assess(method, app, id, args, before = null) {
    let next = args;
    const find = (page, label, role) => {
      const same = (page?.items ?? []).filter((i) => (role == null || i.role === role) && sameLabel(i.label, label));
      const hit = same.find((i) => i.index === args[0]) ?? (same.length === 1 ? same[0] : null);
      if (!hit) throw new Error("the page changed before this payment step and its button is no longer there; nothing was sent. Observe the app again.");
      next = [hit.index, args[1]?.captureId ? { ...args[1], captureId: x.lastCaptureId?.(app) ?? undefined } : args[1]];
    };
    const byIndex = method === "click" && Number.isInteger(args[0]);
    if (before) { const p = await reread(id, app); if (byIndex && p) find(p, before.label, before.role); }
    const t = await see(method, app, id, next);
    if (!t) return null;
    const v = t.enter || t.drags ? { pay: t.page?.checkout, why: t.enter ? "Return on a checkout page" : "slide to pay" } : judge(t);
    if (!v.pay) return null;
    // The facts come from the accessibility text read now, which is exact; OCR only where that holds nothing.
    let page = before ? looks.known(id) : await reread(id, app);
    if (!before && byIndex && page) find(page, t.label, t.role);
    if (!page || page.thin || !(page.checkout || page.hasPay)) page = t.page ?? page;
    const amount = amountOf(page, t.label), payee = payeeOf(page);
    const url = page.url.split(/[?#]/)[0], title = page.title.replace(/\d+/g, "#");
    const action = actionOf(t.label, page.title);
    return { method, app, args: next, label: t.label, role: t.role, amount, payee, action, why: v.why, url, title,
      mark: [app, url || title, labelKey(t.label), amount ? `${amount.value} ${amount.currency}` : "?", payee ?? "?"].join("|"), said: page.lines.join(" "), lines: page.lines };
  }

  async function step(method, app, given, send) {
    const id = await idOf(app), token = typeof given[0] === "string" && /^(?:click|scroll)$/.test(method) ? TOKEN.exec(given[0]) : null;
    let args = token ? [Number(token[1]), ...given.slice(1)] : given;
    if (gate.pending && (method === "drawFront" || OWN.test(String(app ?? "").trim()))) throw new Error("OpenSkydive is asking the user about a step; nothing was sent. Wait for the user's answer.");
    if (Number.isInteger(args[0]) && (method === "click" || method === "scroll") && looks.moved(id)) throw new Error(`the elements of ${app} were renumbered while the user was asked about a step; nothing was sent. Observe the app again.`);
    try {
      if (method === "scroll" || method === "drawFront") return await send(given);
      const pays = await assess(method, app, id, args), seen = pays ? {} : await sight(method, app, id, args);
      let want = pays ?? (seen.act && !seen.act.clear ? seen.act : null);
      if (!want) { const r = await send(seen.act ? seen.act.args : given); acts.sent(id, method, args, seen.t ?? { page: looks.known(id) }, seen.act); return r; }
      const kind = want.kind, look = (a, w) => (kind ? sight(method, app, id, a, w).then((s) => s.act ?? null) : assess(method, app, id, a, w)), words = (w, lang) => (kind ? actQuestion : question)(w, lang);
      for (let round = 0, changed = false; want; round++, changed = true) {
        const lang = langOf(consentScope().words, want.said);
        if (round >= ROUNDS) throw new PaymentDeclined("changed", lang, kind);
        const r = await gate.ask({ ...want, changed, lang, text: words({ ...want, changed }, lang) });
        looks.shots.delete(id);
        if (!r.allowed) { acts.drafts.closed(id); throw new PaymentDeclined(r.reason, lang, kind, { words: r.words }); }
        const now = await look(want.args, want);
        if (!now) throw new Error("the page changed while the user was asked about this step; nothing was sent. Observe the app again.");
        args = now.args;
        if (now.mark === want.mark && now.title === want.title) break;
        log("consent: the step changed after the answer; asking again");
        want = now;
      }
      if (consentScope().signal?.aborted) throw new PaymentDeclined("stopped", langOf(consentScope().words, want.said), kind);
      const r = await send(args);
      acts.sent(id, method, args, seen.t, kind ? want : null);
      return r;
    } finally { looks.touched(id); }
  }
  x.checkStep = (method, app, args, send) => (inside.getStore() ? send(args) : step(method, app, args, (a) => inside.run(true, () => send(a))));

  for (const name of METHODS) {
    const fn = x[name];
    if (typeof fn !== "function") continue;
    x[name] = async function consented(app, ...rest) { return x.checkStep(name, app, rest, (a) => fn.call(this, app, ...a)); };
  }
  const client = x.client;
  if (typeof client?.call === "function") {
    const call = client.call;
    client.call = async function consentedCall(op, args = {}, ...rest) {
      if (inside.getStore() || !OPS[op] || !args?.app) return call.call(this, op, args, ...rest);
      return x.checkStep(op, args.app, OPS[op](args), (a) => call.call(this, op, op === "click" ? { ...args, target: a[0] } : args, ...rest));
    };
  }
  return x;
}

/** A step known only by its name (a Shortcut): asked about when the name says it pays, deletes, posts or sends. */
export async function checkNamed(gate, name, app) {
  if (!gate) return;
  const pays = ["pay", "bare"].includes(labelKind(name)) || /支付|付款|转账|轉帳|充值|打赏|\b(?:pay|payment|transfer|donate|top[- ]?up)\b/i.test(String(name));
  const kind = pays ? undefined : { delete: "delete", remove: "delete", publish: "publish", send: "message" }[actKind(name)];
  if (!pays && !kind) return;
  const lang = langOf(consentScope().words, name), why = "a named automation", mark = `${app}|${labelKey(name)}`;
  const info = kind ? { kind, action: kind, what: name, text: name, to: null, app, why, mark } : { action: actionOf(name), amount: null, payee: null, app, why, mark };
  const r = await gate.ask({ ...info, lang, text: (kind ? actQuestion : question)(info, lang) });
  if (!r.allowed) throw new PaymentDeclined(r.reason, lang, kind);
}
