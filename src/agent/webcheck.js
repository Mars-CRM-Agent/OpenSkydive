// The check before "done" in a browser, by code (verify.js runs it before the verdict): a run that
// typed into a browser may not answer while the page never changed. The planner typed "Pinterest\n"
// into Chrome's address bar, the background Return loaded nothing, and the run answered that it had
// searched (founder 2026-12-21). Two signs, read from the browser's newest state:
// 1. its address bar still holds text the run typed (typed, never submitted);
// 2. the request asks to search or open a site, and the window's title is the same as before the work.
// open_app with url or search checks its own page (weblink.js), so a browser opened that way is not asked.
// A state read less than FRESH_MS after the run's last change of the browser may show a page still
// loading (a live planner's video frame stands in for observe, verify.js sawLive): that run is asked
// to look again first, once.
import { isBrowser } from "./weblink.js";

const BAR = /\b(?:edit|text field|combo box|search text field)\s+(?:Description:\s*)?(?:Address and search bar|Address bar|Smart Search field|Search or enter website name|地址和搜索栏|地址栏和搜索栏|地址栏|智能搜索栏|網址與搜尋列|網址列和搜尋列|網址列)(?=[,\s]).*?\bValue: (.*?)(?:, (?:Secondary Actions|Help|ID): |$)/i;
const TITLE = /^Window: "(.*)", App:/m;
// A request to search the web or open a website.
const WEB_ASK = /搜索|搜一下|查一下|搜尋|打开.{0,20}(网站|网址|网页|官网)|打開.{0,20}(網站|網址|網頁)|访问|訪問|\bsearch\b|\blook up\b|\bgo to\b|\bopen\b.{0,40}\b(site|website|page|url)\b|\.(com|org|net|cn|io)\b/i;

export const barValue = (state) => {
  for (const line of String(state ?? "").split("\n")) { const m = BAR.exec(line); if (m) return m[1].trim(); }
  return null;
};
export const windowTitle = (state) => TITLE.exec(String(state ?? ""))?.[1] ?? null;
export const FRESH_MS = 1500;

// Why the browser page is not done, as {en, zh} (the HUD shows the user's language), or null. states: verify.js Verifier.states; typed: lowercased app ->
// [texts typed there]; web: lowercased apps opened with url or search; said: the user's words;
// changedAt: lowercased app -> when the run last changed it. {fresh: app} when the newest state is too new to judge.
export function webStuck({ states, typed, web, said = [], changedAt = new Map(), now = Date.now() }) {
  for (const [key, s] of states) {
    if (!s.changed || !s.now?.state || web.has(key) || !isBrowser(s.app)) continue;
    const texts = (typed.get(key) ?? []).map((t) => t.replace(/[\r\n]+/g, "").trim()).filter(Boolean);
    if (!texts.length) continue;
    if ((s.now.at ?? now) - (changedAt.get(key) ?? 0) < FRESH_MS) return { fresh: s.app };
    const bar = barValue(s.now.state);
    if (bar && texts.some((t) => t === bar)) {
      return { en: `${s.app}'s address bar still holds "${bar}", which was typed but never opened: no page loaded`,
        zh: `${s.app} 的地址栏里只有输入的「${bar}」，没有打开任何网页` };
    }
    const before = windowTitle(s.before?.state), now = windowTitle(s.now.state);
    if (WEB_ASK.test(said.join("\n")) && before != null && before === now) {
      return { en: `${s.app} still shows the page "${now}" it showed before the work: the search or website never loaded`,
        zh: `${s.app} 仍停在原来的「${now}」页面，搜索结果或网站没有打开` };
    }
  }
  return null;
}

export const LOOK_AGAIN = (app) => `Before you answer, observe "${app}" again with screenshot true: a page may still have been loading ` +
  "when it was last read. Say the page is open only if that observation shows it.";

// The message that sends the run back, once.
export const WEB_PUSH = (why) => `The page is not open: ${why}. Typing into the address bar did not load it. Call open_app on ` +
  "that browser with search (the words to search for) or url (the website's address), and answer only from what its result says " +
  "the browser shows.";
