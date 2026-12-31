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
import { isBrowser, pageHost, pageLoaded, pageShown, webTarget, winImage } from "./weblink.js";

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

// The site a host belongs to: pinduoduo.com for www. and en.pinduoduo.com, a.com.cn for www.a.com.cn.
const site = (host) => { const l = String(host ?? "").toLowerCase().split("."); return l.slice(/^(?:com|co|net|org|gov|edu|ac)$/.test(l.at(-2)) && l.at(-1).length === 2 ? -3 : -2).join("."); };

/** Reads the browser's window now: does it show the target, or the page of the same site it was sent on to? x: the executor, or null. */
export async function readPage(x, app, target, os = platform.name) {
  if (!x?.ax) return false;
  const image = os === "win32" ? `${winImage(app)}.exe` : app;
  try { if (os === "win32") x.unbind?.(image); const state = await x.ax(image); return pageShown(state, target) || (pageLoaded(state) && site(pageHost(state)) === site(target.host)); } catch { return false; }
}

export const OPEN_PUSH = (f) => `The last ${f.name} on "${f.app}" failed, and nothing since shows that it worked: ${f.text.slice(0, 400)}\n` +
  "So you cannot say it is open or done. Observe the app with screenshot true and answer only from what it shows. If what the user asked for is not there, " +
  (f.target ? "do not guess another address: open_app with search and the user's own words, or " : "do it another way, or ") +
  "answer starting with \"NOT DONE:\" and say plainly what did not work.";

export class OpenCheck {
  // read: (app, target) => Promise<boolean>, readPage on the run's executor.
  constructor(read = async () => false) { this.read = read; this.failed = null; this.asked = false; }

  note(results) {
    for (const r of results) {
      const name = r.call.function.name, args = argsOf(r.call), app = r.app ?? args.app, text = String(r.text ?? "");
      if (!app || !(OPENS.has(name) || CHANGES.has(name) || CHECKS.has(name)) || NOT_IT.test(text)) continue;
      const f = this.failed, same = f && keyOf(app) === keyOf(f.app);
      if (/^(?:error|failed)/.test(text)) {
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
    // A failed click or key may be an extra step after the work was done (1 of 176 replayed runs): asked about, never the end.
    if (this.asked) return OPENS.has(f.name) ? { end: unfinished(said) } : null;
    this.asked = true;
    return { push: OPEN_PUSH(f) };
  }
}
