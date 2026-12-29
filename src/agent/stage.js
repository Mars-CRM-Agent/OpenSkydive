// Voice tasks work in front of the user (founder 2026-12-24): an instruction spoken in OpenSkydive's own command
// bar (context.input "voice", sent by the apps) is watched, so the app each step works in comes to the front
// before the step, and the user sees every action. Everything else keeps working in the background: typed
// instructions as before, and runs an outside agent starts (MCP, the channel, tasks.js) unless the user asks.
//
// The user stays in charge of the front:
//   - An app the run brought up that is no longer in front, with neither it nor OpenSkydive there now, means the
//     user switched away on purpose. The run then goes on in the background and raises nothing more, until the
//     user speaks to it again (arm(): a voice steer or follow-up).
//   - High-risk apps (password managers, terminals, consent UI; highrisk.js) are never raised: nothing is
//     driven there anyway, and raising one would show its contents.
//   - Raising is the only thing done here: approvals, payment, delete and publish questions run as before.
// `deps` (tests): front() -> {name, bundle?} | null, raise(app) -> Promise, highRisk(app) -> Promise<hit|null>,
// resolve(name, app) -> the app the tool will really act on (a generic "browser" is the default browser, browser.js),
// bound(app) -> the window the run works in when it picked another document of the app (Windows hwnd), or null.
import { highRiskApp } from "../executor/highrisk.js";
import { isGenericBrowser, whichBrowser } from "./browser.js";

// "browser" / 浏览器 names no app: the tool acts on the default (or the one open) browser, so that one is shown.
const resolveApp = async (name, app) => (isGenericBrowser(app) ? (await whichBrowser(name)).app ?? null : app);

// Tools that act on `args.app` and so show it (open_app starts it; observe reads it before the next step).
const SHOWS = new Set(["open_app", "activate_app", "observe", "click", "type_text", "press_key", "scroll", "wait_for", "fill_password"]);
const SELF = /^(openskydive|openskydivenative|fun\.brezza\.openskydive(\.app)?|openskydive(-native)?\.exe)$/i;

/** Did the user's words in the bar come by voice? */
export const spoken = (context) => context?.input === "voice";

const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/\.(app|exe)$/, "");
/** Is `front` ({name, bundle}) the app `app` names? Names are compared loosely (display name, bundle id, image). */
export function isApp(front, app) {
  if (!front || !app) return false;
  const want = norm(app);
  return [front.name, front.bundle, front.exe].some((x) => x && (norm(x) === want || norm(x).endsWith(`.${want}`) || want.endsWith(`.${norm(x)}`)));
}
const isSelf = (front) => !!front && [front.name, front.bundle, front.exe].some((x) => x && SELF.test(String(x).trim()));
// The same window (Windows hwnd) or process (macOS pid) as `held`. A Windows Store app's window belongs to
// ApplicationFrameHost, not to the app it shows (Calculator, Settings), so its name never matches the app.
const sameWindow = (front, held) => !!front && !!held && (front.hwnd != null ? front.hwnd === held.hwnd : front.pid != null && front.pid === held.pid);
// The same process as `held` (Windows; macOS fronts are compared by pid above already): another window of an app the run
// brought up. ApplicationFrameHost hosts every Store app, so for it only the window itself counts.
const sameProcess = (front, held) => !!front && !!held && front.hwnd != null && front.pid != null && front.pid === held.pid && !/^applicationframehost$/i.test(String(front.name ?? ""));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export class Stage {
  constructor({ front, raise, highRisk = (app) => highRiskApp(app), resolve = resolveApp, bound = () => null, log = () => {}, settle = () => pause(400) } = {}) {
    Object.assign(this, { front, raise, highRisk, resolve, bound, log, settle });
    this.shown = null; // the app this run brought to the front last
    this.held = null; // the window in front right after that (the app's own, whatever its process is named)
    this.yielded = false; // the user took the front: background from here on
    this.mine = []; // every front this run brought up (held after each raise)
  }

  /** Is `now` a window, or another window of the process, that this run itself brought to the front? Closing a window the
   *  run showed puts the window behind it in front: another document of the same app, or an app an earlier step showed.
   *  That is the run's own doing, not the user switching away (Windows voice runs that closed a Word document with
   *  Alt+F4 stopped showing their steps, once with Word's other document in front and once with Excel, 2026-12-29). */
  ours(now) { return this.mine.some((h) => sameWindow(now, h) || sameProcess(now, h)); }

  /** Remembers a front this run showed its step in (once per window). */
  keep(f) { if (f && !this.mine.some((h) => sameWindow(f, h))) this.mine.push(f); }

  /** The user spoke to the run again: it may show its work again. */
  arm() { if (this.yielded) this.log("stage: the user spoke again; steps show in front again"); this.yielded = false; this.shown = null; this.held = null; this.mine = []; }

  /** Before a tool call: brings its app to the front when it is not there. Never throws, never refuses. */
  async before(name, args = {}) {
    const said = typeof args?.app === "string" ? args.app.trim() : "";
    if (!SHOWS.has(name) || !said || this.yielded) return null;
    let app = said;
    try {
      app = await this.resolve(name, said);
      if (!app) return null;
      if (await this.highRisk(app)) return null;
      const now = await this.front();
      // Another document of the app picked by the run must itself be in front: its app only works in the one there.
      const want = await this.bound(app), onIt = want == null || now?.hwnd == null || now.hwnd === want;
      if (onIt && (isApp(now, app) || (app === this.shown && sameWindow(now, this.held)))) { this.shown = app; this.held = now; this.keep(now); return null; }
      // The user switched away: something else is in front, known (an unknown front proves nothing), neither the
      // app nor the window this run raised, not the app this step works in (another of its documents is in front:
      // a Windows voice run that went from Excel to the Word document it picked found Word's other document there
      // and stopped showing its steps, 2026-12-30), not a window this run brought up itself (ours()), and not OpenSkydive.
      if (this.shown && now && !isApp(now, this.shown) && !isApp(now, app) && !sameWindow(now, this.held) && !this.ours(now) && !isSelf(now)) {
        this.yielded = true;
        this.log(`stage: the user switched to ${now.name ?? "another app"}; the run goes on in the background`);
        return null;
      }
      await this.raise(app);
      this.shown = app;
      await this.settle();
      this.held = await this.front();
      this.keep(this.held);
    } catch (e) {
      this.log(`stage: could not bring ${app} up: ${e.message}`);
    }
    return null;
  }
}

/** The gate an AgentRun calls before each tool (loop.js exec): any other gate first, so that a refused step (an app the
 *  user did not name, aim.js) brings nothing to the front; then the stage. `behind(name, args)` true: the step reads an
 *  app in the background and raises nothing (a look at another app than the one named, aim-rules.js readBehind). */
export function stagedGate(stage, gate = null, behind = null) {
  return async (name, args, signal) => {
    const no = gate ? await gate(name, args, signal) : null;
    if (no) return no;
    if (behind && await behind(name, args)) stage.log?.(`stage: ${name} ${args?.app} is read in the background; the user named another app`);
    else await stage.before(name, args);
    return null;
  };
}
