// An answer that says a thing is open or done after the step that should have done it failed (verify.js).
// open_app answered "error: … no page for it appeared … Do not say it is open", and the planner still said
// "Temu 卖家中心的页面已经打开了" (test PC, 2027-01-01: typed and spoken tasks alike, every one of 12 on the typed
// route). Most of those pages had in fact come up after the check gave up, so the browser is read once more first,
// without a model call: a page that is there lets the answer stand. Otherwise the answer goes back once, and after a
// failed open a second such answer ends the run as not done, in the apps' own words (repeat.js unfinished).
import { platform } from "../platform/index.js";
import { appKey } from "./appkey.js";
import { isGenericBrowser } from "./browser.js";
import { unfinished } from "./repeat.js";
import { saysDone } from "./speechtext.js";
import { browserOf } from "../executor/browsers.js";
import { knownHighRisk } from "../executor/highrisk.js";
import { isBrowser, pageLoaded, pageShown, pageUrl, webTarget, winImage } from "./weblink.js";

const OPENS = new Set(["open_app", "activate_app"]);
// A step that was tried and did not work: an open (weblink.js, win32.js, darwin.js, tools.js notOpened) or an action. A call
// refused before it ran (aim-rules.js) and an app that did not come to the front (aim.js arrive) have their own endings.
const TRIED_OPEN = /^error: (?:.{0,200}? was asked to open |open .{1,200}?: |.{0,200}? did not open \(|the background tab did not load)/s, TRIED_ACT = /^failed: /;
const CHANGES = new Set(["click", "type_text", "press_key", "scroll", "draw"]);
const CHECKS = new Set(["observe", "wait_for"]);
// Not the step's own failure: stopped, talked over, refused by a rule or waiting for the user. Those end or go on elsewhere.
const NOT_IT = /^(?:cancelled|(?:error|failed): (?:heard|steered|stopped|refused|.{0,60}\baborted|.{0,40}\bpermission))/i;
const argsOf = (call) => { try { return JSON.parse(call.function.arguments || "{}"); } catch { return {}; } };
const keyOf = (app) => (isBrowser(app) ? "browser" : appKey(app) || String(app ?? "").toLowerCase());

// Another browser only when both are known and differ: "Safari" and "com.apple.Safari" are one. Compared by Windows image
// names, a page that had opened in Safari, Arc or Brave ended the task as not done (v0.1.79, www. to en.pinduoduo.com).
const idOf = (app) => browserOf(knownHighRisk(app))?.id ?? null;
const oneBrowser = (a, b) => { const x = idOf(a), y = idOf(b); return isGenericBrowser(a) || isGenericBrowser(b) || (x && y ? x === y : !y || isBrowser(a)); };

/** Reads the browser's window now: does it show the target, or the page of the same site it was sent on to? x: the executor, or null. */
export async function readPage(x, app, target, os = platform.name) {
  if (!x?.ax) return false;
  const image = os === "win32" ? `${winImage(app)}.exe` : app;
  try { if (os === "win32") x.unbind?.(image); const state = await x.ax(image); return pageShown(state, target); } catch { return false; }
}

export const OPEN_PUSH = (f) => `The last ${f.name} on "${f.app}" failed, and nothing since shows that it worked: ${f.text.slice(0, 400)}\n` +
  "So you cannot say it is open or done. Observe the app with screenshot true and answer only from what it shows. If what the user asked for is not there, " +
  (f.target ? "do not guess another address: open_app with search and the user's own words, or " : "do it another way, or ") +
  "answer starting with \"NOT DONE:\" and say plainly what did not work.";

// Chromium can reveal the scheme and www on focus without navigating.
function pageAddress(state) {
  const url = pageUrl(state);
  return url ? url.host.replace(/^www\./, "") + url.pathname + url.search : null;
}

// A covered click may still reach the browser. Trust a loaded destination,
// never an unchanged result list or an error page.
function landed(state, from) {
  const url = pageAddress(state);
  if (!url || !pageLoaded(state) || url === from.url) return false;
  // Engines can rewrite the query or localize their host.
  return !from.search || (!/^[^/]+\/search\/?(?:\?|$)/i.test(url) && !pageShown(state, from.search));
}

export class OpenCheck {
  // read: (app, target) => Promise<boolean>, readPage on the run's executor.
  constructor(read = async () => false) { this.read = read; this.failed = null; this.asked = false; }

  // The engine reports whether the click was sent separately from its effect.
  // The first click after a search may have no earlier AX state (run-open.js).
  browserClick(plan, result, before) {
    if (!result.ok || result.effect !== "suspected_noop" || !isBrowser(plan.app)) return null;
    if (!plan.steps?.some((step) => "click" in step || "locate_click" in step)) return null;
    const search = this.search && oneBrowser(plan.app, this.search.app) ? this.search.target : null;
    const from = { search, url: pageAddress(before) };
    if (!search && !from.url) from.url = pageAddress(result.state);
    return landed(result.state, from) ? { confirmed: true } : { pending: from };
  }

  note(results) {
    for (const r of results) {
      const name = r.call.function.name, args = argsOf(r.call), app = r.app ?? args.app, text = String(r.text ?? "");
      if (!app || !(OPENS.has(name) || CHANGES.has(name) || CHECKS.has(name)) || NOT_IT.test(text)) continue;
      const f = this.failed, same = f && keyOf(app) === keyOf(f.app);
      if (name === "open_app" && /^ok:/.test(text) && isBrowser(app))
        this.search = args.search ? { app, target: webTarget(app, args) } : null;
      if (r.pendingClick) {
        this.failed = { name, app, text, click: r.pendingClick };
      } else if (f?.click && CHECKS.has(name)) {
        // For a search result, looking at the same list is not evidence of opening
        // the link. Other clicks may do their work in place, e.g. expanding a menu.
        if (/^ok:/.test(text) && oneBrowser(app, f.app) &&
            (f.click.search ? landed(r.state, f.click) : pageLoaded(r.state))) this.failed = null;
      } else if (f?.click && (name === "scroll" || name === "activate_app")) {
        continue;
      } else if (/^(?:error|failed)/.test(text)) {
        if (name === "open_app" ? TRIED_OPEN.test(text) : CHANGES.has(name) && TRIED_ACT.test(text)) { const t = name === "open_app" ? webTarget(app, args) : null; this.failed = { name, app, text, target: t?.url ? t : null }; }
      } else if (f && CHECKS.has(name)) { // a look settles it: at the browser that failed, not at an older page in another one, and on a loaded page
        if (f.target ? oneBrowser(app, f.app) && pageLoaded(r.state) : same || OPENS.has(f.name)) this.failed = null;
      } else if (f && (OPENS.has(name) ? OPENS.has(f.name) || same : same)) this.failed = null;
    }
  }

  /** {push}, {end} or null, for an answer of the run (Verifier.review). */
  async review(answer, said = []) {
    const f = this.failed;
    if (!f || !saysDone(answer)) return null;
    if (f.target && await this.read(f.app, f.target)) { this.failed = null; return null; }
    // An ordinary failed input can be an extra step. An unresolved covered browser click needs a readback.
    if (this.asked) return OPENS.has(f.name) || f.click ? { end: unfinished(said) } : null;
    this.asked = true;
    return { push: OPEN_PUSH(f) };
  }
}
