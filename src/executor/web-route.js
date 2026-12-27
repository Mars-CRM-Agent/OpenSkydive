// The direct web route on an executor (web-cdp.js): clickText and type on a Chromium browser that is on and has its
// DevTools port open go to the page over CDP, by element and without screen coordinates; anything else (Safari,
// Firefox, no port, no matching element, a CDP error) falls back to the executor's own method. Applied inside the
// guard (native/backend.js), so a browser that is off is refused before this runs.
import { knownHighRisk } from "./highrisk.js";
import { browserOf } from "./browsers.js";
import { TargetEnded } from "../web-core/cdp-ws.js";
import { ElementBlocked, openPage } from "../web-core/web-cdp.js";

export function webRoute(x, { open = openPage, log = () => {} } = {}) {
  if (x.webRoute) return x;
  x.webRoute = true;
  const chromium = (app) => { const b = browserOf(knownHighRisk(app)); return b && b.id !== "safari" && b.id !== "firefox" ? b : null; };
  // fn(page) -> a result, or null to fall back. The page is closed after each call.
  const onPage = async (app, what, fn) => {
    const b = chromium(app);
    if (!b) return null;
    let page = null;
    try {
      page = await open(b.id);
      if (!page) return null;
      const r = await fn(page);
      if (r != null) log(`web: ${what} in ${b.name} over CDP`);
      return r;
    } catch (e) {
      if (e instanceof ElementBlocked || e instanceof TargetEnded) throw e;
      log(`web: ${what} in ${b.name} fell back (${e.message})`); return null;
    } finally { page?.close(); }
  };
  const clickText = x.clickText, type = x.type;
  // Text goes over CDP only right after a CDP element click on that app, so it lands in the element that click
  // focused; any other input there (a native click into the address bar, a key) hands focus back to the native route.
  const focused = new Set();
  for (const name of ["click", "key", "drag", "scroll", "clickPoint"]) {
    const fn = x[name];
    if (typeof fn === "function") x[name] = function (app, ...rest) { focused.delete(String(app).toLowerCase()); return fn.call(this, app, ...rest); };
  }
  if (typeof clickText === "function") {
    x.clickText = async function (app, text, ...rest) {
      focused.delete(String(app).toLowerCase());
      const hit = await onPage(app, `click "${text}"`, (p) => p.clickText(text));
      if (hit) focused.add(String(app).toLowerCase());
      return hit ? `ok (web element <${hit.tag}> "${hit.label}")` : clickText.call(this, app, text, ...rest);
    };
  }
  if (typeof type === "function") {
    x.type = async function (app, text, ...rest) {
      // Line breaks and tabs act as keys: those texts keep the native route.
      const done = /[\n\t]/.test(text) || !focused.has(String(app).toLowerCase()) ? null : await onPage(app, "type", async (p) => { await p.insertText(text); return "ok"; });
      return done ?? type.call(this, app, text, ...rest);
    };
  }
  return x;
}
