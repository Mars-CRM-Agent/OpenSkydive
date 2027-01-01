// Opening a web address or a web search in a browser, and checking that the page came up.
// Chrome on macOS takes text typed into its address bar in the background, but a background Return
// there only reloads the current page (its omnibox offers no AXConfirm, and the SkyLight Return is
// taken as a reload), so a run answered "searched" over a bar that only held "Pinterest" (founder
// 2026-12-21). Safari's bar does submit in the background; Windows browsers are never driven at all
// (high risk). So open_app takes url or search and hands the address to the browser as a link click
// would (`open -g -a` on macOS, the browser executable on Windows). Chrome and Edge come to the front when
// they open a link from outside, so the loop runs this as a foreground action, like activate_app.
// A real navigation must be visible even if this title or address was already on screen.
import { setTimeout as delay } from "node:timers/promises";
import { execFile } from "node:child_process";
import { address, matches, redirected, traceRedirect } from "./webaddress.js";
import { platform } from "../platform/index.js";
import { appWindows } from "../wintitles.js";
import { knownHighRisk } from "../executor/highrisk.js";
import { browserAllowed, browserOf } from "../executor/browsers.js";
import { openBackground } from "../web-core/web-cdp.js";
import { barValue, windowTitle } from "./webcheck.js";

// A Chromium browser that is on and has its DevTools port open (web-cdp.js): the page opens in a background tab.
const backgroundTab = async (app, url, signal) => {
  const hit = knownHighRisk(app), b = browserOf(hit);
  return b && b.id !== "safari" && b.id !== "firefox" && browserAllowed(hit) ? openBackground(b.id, url, { signal }) : null;
};

const BROWSER = /chrome|chromium|safari|edge|msedge|firefox|brave|opera|vivaldi|arc\b|zen|browser|浏览器|瀏覽器/i;
export const isBrowser = (app) => BROWSER.test(String(app ?? ""));

// A new tab's own title: not a loaded page.
const BLANK = /^(new tab|untitled|无标题|無標題|正在加载[.…]*|正在載入[.…]*|loading[.…]*|about:blank|start page|favorites|新标签页|新分頁|新索引標籤|起始页|起始頁|個人收藏|个人收藏)?$/i;

// The search page of a query in this browser: Edge's own engine is Bing, every other browser's is Google.
export function searchUrl(app, query) {
  const q = encodeURIComponent(String(query).trim());
  return /edge/i.test(String(app)) ? `https://www.bing.com/search?q=${q}` : `https://www.google.com/search?q=${q}`;
}

// The address to open for {url, search}, or {error}. A bare host (pinterest.com) gets https://.
// Only http and https: a local file goes through file, and script or data URLs are refused.
export function webTarget(app, { url, search } = {}) {
  const u = typeof url === "string" ? url.trim() : "";
  const s = typeof search === "string" ? search.trim() : "";
  if (u && s) return { error: "give url or search, not both" };
  if (s) { const url = searchUrl(app, s); return { url, query: s, host: new URL(url).hostname }; }
  if (!u) return null;
  if (/\s/.test(u)) return { error: `"${u}" is not a web address: pass words to look up as search instead` };
  const full = /^[a-z][\w+.-]*:\/\//i.test(u) || /^(javascript|data|vbscript|about|mailto|file|blob):/i.test(u) ? u : `https://${u}`;
  let parsed;
  try { parsed = new URL(full); } catch { return { error: `"${u}" is not a web address` }; }
  if (!["http:", "https:"].includes(parsed.protocol)) return { error: `only http and https addresses open in a browser (got ${parsed.protocol})` };
  if (!parsed.hostname.includes(".") && parsed.hostname !== "localhost") return { error: `"${u}" is not a web address: pass words to look up as search instead` };
  return { url: parsed.href, host: parsed.hostname };
}

// The names a page of this host is known by: pinterest for www.pinterest.com.
const LABELS = (host) => String(host ?? "").toLowerCase().split(".").filter((l, i, all) => l !== "www" && i < all.length - 1 && l.length > 2);

// Windows: the main window titles of a browser's processes (the image name: Edge is msedge).
export const winImage = (app) => {
  const a = String(app).toLowerCase().replace(/\.exe$/, "");
  if (/edge/.test(a)) return "msedge";
  if (/chrome|谷歌/.test(a)) return "chrome";
  if (/firefox|火狐/.test(a)) return "firefox";
  return a.split(/[\\/]/).pop().replace(/\s+/g, "");
};
export function winTitles(app, run = execFile, signal) {
  // A Chinese system writes PowerShell output in its OEM code page (936): ask for UTF-8, or Chinese titles arrive garbled.
  const ps = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Process -Name '${winImage(app).replaceAll("'", "''")}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle }`;
  return new Promise((ok) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 8000, windowsHide: true, signal },
    (e, out) => ok(e ? [] : String(out).split(/\r?\n/).map((t) => t.trim()).filter(Boolean))));
}

// The titles of the browser's windows (macOS: every titled window; Windows: each process's main window).
export async function browserTitles(app, os = platform.name, signal) {
  if (os === "win32") return winTitles(app, execFile, signal);
  return (await appWindows(app)).map((w) => w.title);
}

// Chrome and Edge can include a profile and a zero-width space in the window suffix.
const SUFFIX = /\s*[-–—]\s*(google chrome|safari|microsoft.? edge|mozilla firefox|brave)\s*$/i;
const squash = (s) => s.toLowerCase().replace(/[\s\p{P}]+/gu, "");
// Edge appends a changing tab count before the profile name. Neither belongs to the page.
const bare = (title) => title.replace(/\s+[-–—]\s+[^–—-]+(?=\s+[-–—]\s+microsoft.? edge$)/i, "").replace(SUFFIX, "")
  .replace(/\s+(?:和另外\s*\d+\s*个页面|和其他\s*\d+\s*個頁面|and \d+ (?:more |other )?(?:pages?|tabs?))$/i, "").trim();
// UI Automation may expose only the tabs that fit. Edge's window caption still
// counts the whole strip. Only parse a counter next to the browser suffix.
function edgePages(title) {
  const m = /\s+(?:和另外\s*(\d+)\s*个页面|和其他\s*(\d+)\s*個頁面|and (\d+) (?:more |other )?(?:pages?|tabs?))\s+[-–—]\s+(?:.+?\s+[-–—]\s+)?microsoft.? edge$/i.exec(title);
  return m ? Number(m[1] ?? m[2] ?? m[3]) + 1 : null;
}

const loading = (t) => /^(https?:\/\/)?(?:localhost|[\w-]+(?:\.[\w-]+)+)(:\d+)?([/?#]\S*)?$/i.test(t);
const failure = /(?:^|\s+[-–—]\s+)(?:network error|failed to open page)\s*$|^(?:privacy error|this site can.t be reached|problem loading page|server not found|safari can.t open the page|无法访问此网站|无法访问该网页|隐私设置错误|無法連上這個網站|無法開啟網頁)/i;

// The bar and the title must come from one window. Count tabs in the browser chrome only,
// not tabs inside the web page. Safari can reload a URL in place without changing its title.
function snapshot(state) {
  const title = windowTitle(state);
  if (title == null) return null;
  // Edge can expose old tabs as documents before the browser toolbar. The first
  // document after the address bar is the active page, including browser errors.
  let bar, first, active;
  let documentDepth = Infinity;
  const rows = [];
  let busy = false;
  for (const line of state.split("\n")) {
    const depth = line.search(/\S/);
    if (depth > documentDepth) continue;
    if (/^\t*\d+ (?:document|html content)\b/.test(line)) {
      documentDepth = depth;
      first ??= line;
      if (bar) active ??= line;
      continue;
    }
    documentDepth = Infinity;
    bar ??= barValue(line);
    if (/^\t*\d+ (?:tab item\b|tab .*?\b(?:TabBarTab\?|close tab))/i.test(line)) rows.push(line);
    if (/^\t*\d+ button (?:Stop loading|停止载入|停止加载|停止載入)/i.test(line)) busy = true;
  }
  // With no toolbar exposed, keep the first main frame. Never search for a matching URL in other tabs.
  const document = /, ID: RootWebArea, Value: (\S+?)(?:, Secondary Actions:|$)/.exec(bar ? active : first)?.[1];
  const tabs = rows.filter((l) => l.includes(bare(title))).length;
  const selected = rows.findIndex((l) => l.includes("(selected)"));
  const slot = selected >= 0 ? selected : rows.findLastIndex((l) => l.includes(bare(title)));
  return { title, bar: document ?? bar, tabs, total: rows.length, busy, slot, selected };
}

export function landedTitle(before, after, { query, host, url, bar, moved = false } = {}) {
  const count = (list, t) => list.filter((x) => bare(x) === bare(t)).length;
  const verified = matches(bar, { query, host, url });
  if (bar && host && !verified) return null;
  return after.find((t) => {
    const page = bare(t);
    if (!page || BLANK.test(page) || loading(page) || failure.test(page)) return false;
    if (!moved && count(after, t) <= count(before, t)) return false;
    // Google's interstitial can briefly show the search URL before redirecting to a challenge.
    if (query && /^Google (?:Search|搜索|搜尋)$/i.test(page)) return false;
    if (query) return squash(page).includes(squash(query)) || /google|bing|搜索|搜尋|search/i.test(page);
    return !host || verified || LABELS(host).some((l) => squash(page).includes(l));
  }) ?? null;
}

/** Does this browser window (AX text) show a loaded page, and is it the target's? */
export function pageLoaded(state) { const s = snapshot(String(state ?? "")); return !!s && !/^chrome-error:/.test(s.bar ?? "") && !!landedTitle([], [s.title]); }
export function pageUrl(state) { return address(snapshot(String(state ?? ""))?.bar); }
export function pageHost(state) { return pageUrl(state)?.hostname ?? ""; }
export function pageShown(state, target) {
  const s = snapshot(String(state ?? ""));
  return !!s?.bar && (redirected(s.bar, target) ? !!landedTitle([], [s.title]) : !!landedTitle([], [s.title], { ...target, bar: s.bar }));
}

// Without accessibility, only a transition through the requested address in a single
// window can establish that an unchanged title belongs to a new navigation.
export function movedTitles(before, after, target = {}) {
  if (before.length !== 1 || after.length !== 1 || before[0] === after[0]) return false;
  const page = bare(after[0]);
  if (!loading(page)) return false;
  if (!target.query) return matches(page, target);
  // The loading title can truncate a query. Its prefix and engine must both match.
  const prefix = address(page)?.searchParams.get("q");
  return !!prefix && target.query.startsWith(prefix) && matches(page, { host: target.host });
}

export async function awaitPage(app, before, { query, host, url, read, prior, timeoutMs = 15000, every = 200, titles = browserTitles, now = Date.now, signal, sleep = (ms) => delay(ms, undefined, { signal }) } = {}) {
  const end = now() + timeoutMs;
  const target = { query, host, url };
  let reloading = false, moved = false, started = false;
  const followed = traceRedirect(target, prior);
  for (;;) {
    signal?.throwIfAborted();
    const current = await read?.();
    signal?.throwIfAborted();
    const after = current?.bar ? [current.title] : current?.windows?.length ? current.windows.map((w) => w.title) : await titles(app);
    signal?.throwIfAborted();
    let title;
    if (current?.bar) {
      const exact = matches(current.bar, target);
      // A title already visible in another window must neither mask a fresh tab
      // nor count as one just because the user switched to that window.
      const known = current.id != null && prior?.windows?.length;
      const previous = known ? prior.windows.filter((w) => w.window === current.id).map((w) => w.title)
        : prior ? [...before, prior.title] : before;
      const sameWindow = prior && current.id === prior.id;
      const count = current.id != null && previous.length === 1 ? edgePages(previous[0]) : null;
      const tabs = sameWindow ? prior.tabCount : prior?.windows?.find((w) => w.window === current.id && w.pid === current.pid)?.tabCount;
      const grew = (count != null && edgePages(current.title) > count) || (tabs > 0 && current.tabCount > tabs);
      // With a counter-only baseline, the first read can still show the previous error page.
      if (/^chrome-error:/.test(current.bar) && (grew || (count == null && prior?.bar !== current.bar))) return { title: null, titles: after };
      const newTab = (grew || (sameWindow && current.total > prior.total)) &&
        !(sameWindow && current.selected >= 0 && current.selected < prior.total);
      const initial = !before.length && !prior;
      const pending = BLANK.test(bare(current.title)) || loading(bare(current.title));
      if (pending && exact) started = true;
      const traced = followed(current, newTab || initial, pending && exact);
      const redirect = !exact && (traced || ((newTab || initial || (known && !previous.length)) && redirected(current.bar, target)));
      const here = exact || redirect;
      if (failure.test(bare(current.title)) && here && (started || newTab || !previous.includes(current.title))) return { title: null, titles: after };
      const alreadyHere = sameWindow && matches(prior.bar, target);
      if (here && sameWindow && prior.bar && !prior.busy && current.busy) reloading = true;
      if (here && alreadyHere && movedTitles([prior.title], after, target)) reloading = true;
      const added = sameWindow && current.total > prior.total && current.tabs > 0 &&
        (bare(prior.title) !== bare(current.title) || current.tabs > prior.tabs);
      // An existing tab can finish loading or retitle itself even if the open did nothing.
      const fresh = added || (grew && here) || (sameWindow && reloading && !current.busy) ||
        (sameWindow && prior.bar && !alreadyHere && bare(prior.title) === bare(current.title));
      // The old title can outlive its address while a new page starts loading.
      const stale = current.busy && sameWindow && prior.bar && !alreadyHere && bare(prior.title) === bare(current.title);
      if (!stale && (!alreadyHere || fresh)) title = landedTitle(previous, after, { ...(redirect ? {} : target), bar: current.bar, moved: fresh || redirect });
    } else {
      followed(null);
      moved ||= movedTitles(before, after, target);
      title = landedTitle(before, after, { ...target, moved: moved && after.length === 1 });
    }
    if (title) return { title };
    if (now() >= end) return { title: null, titles: after };
    await sleep(every);
  }
}

// A link may open in a second window while the first stays put. Read likely repeat
// targets before launch, then inspect those and changed windows by handle and process.
async function readWindows(x, image, prior, target, signal) {
  const result = await x.op("ax", { app: image, full: true, web: true });
  const windows = (result.windows ?? []).map((w) => ({ ...w }));
  const page = (r) => {
    const state = snapshot(r.text);
    return state && { ...state, id: r.bound?.window, pid: r.bound?.pid, tabCount: r.tabCount, windows };
  };
  const main = page(result);
  if (!main || (prior && (main.id !== prior.id || main.title !== prior.title))) return main;
  for (const w of windows) {
    if (signal?.aborted || w.window === main.id || !w.title || !w.pid) continue;
    const old = prior?.windows?.find((p) => p.window === w.window && p.pid === w.pid);
    if (!prior && (image !== "chrome.exe" || !landedTitle([], [w.title], target))) continue;
    if (old?.title === w.title && !old.tabCount) continue;
    x.unbind?.(image);
    const bind = { window: w.window, pid: w.pid };
    const r = await x.op("ax", { app: image, web: true, bind }).catch(() => null);
    if (r?.bound?.window !== w.window || r.bound.pid !== w.pid) continue;
    const other = page(r);
    if (!matches(other?.bar, target) && !redirected(other?.bar, target)) continue;
    if (!prior) w.tabCount = other.tabCount;
    else if (old?.title !== w.title || other.tabCount > old.tabCount) return other;
  }
  return main;
}

// Opens target ({url, query, host} from webTarget) in the browser app and waits for its page.
// x: the executor (its ax reads the browser window without input), or null.
// The tool's answer: "ok: …" only when a window shows the page, else "error: …" saying what the browser shows.
export async function openWeb(app, target, { open = platform.openApp, os = platform.name, titles = browserTitles, x = null, timeoutMs, signal, background = backgroundTab } = {}) {
  signal?.throwIfAborted();
  const bg = await background(app, target.url, signal).catch(() => null);
  signal?.throwIfAborted();
  if (bg && (!bg.title || failure.test(bare(bg.title)))) return "error: the background tab did not load the requested page.";
  if (bg) return `ok: ${app} opened ${target.query ? `the search for "${target.query}"` : target.url} (${target.url}) in a background tab (no focus taken); the page is "${bg.title}"`;
  const image = os === "win32" ? winImage(app) + ".exe" : app;
  let prior = null;
  const read = async () => {
    if (!x?.ax) return null;
    try {
      if (os === "win32") x.unbind?.(image);
      if (os === "win32" && x.op && x.winRows) return await readWindows(x, image, prior, target, signal);
      const page = snapshot(await x.ax(image));
      if (page && os === "win32") {
        page.id = x.bindings?.bound(image)?.window;
        page.windows = x.winRows?.all.get(image);
      }
      return page;
    } catch { return null; }
  };
  // The native pid probe never launches a browser. Reuse its window list instead of
  // starting PowerShell just to collect the same titles before every Windows open.
  const running = x?.op ? await x.op("pid", { app: image }, 2000).catch(() => null) : null;
  const list = (a) => titles(a, os, signal);
  signal?.throwIfAborted();
  const windows = running ? null : await list(app);
  signal?.throwIfAborted();
  // The native window reply already includes every window title. With a tab
  // counter we only need a full accessibility read after launching the URL.
  if (running?.pid && image === "msedge.exe" && x.winRows) {
    x.unbind?.(image);
    const r = await x.op("window", { app: image }).catch(() => null);
    const id = r?.bound?.window, title = r?.windows?.find((w) => w.window === id)?.title;
    if (id != null && edgePages(title) != null) prior = { id, title, windows: r.windows };
    signal?.throwIfAborted();
  }
  if (!prior && (running ? running.pid : windows.length)) prior = await read();
  signal?.throwIfAborted();
  const before = windows ?? prior?.windows?.map((w) => w.title) ?? (prior ? [prior.title] : running.pid ? await list(app) : []);
  signal?.throwIfAborted();
  await open(os === "win32" ? winImage(app) : app, { url: target.url, signal });
  const page = await awaitPage(app, before, { ...target, prior, read, timeoutMs, signal, titles: list });
  const what = target.query ? `the search for "${target.query}"` : target.url;
  if (page.title) return `ok: ${app} opened ${what} (${target.url}); its window now shows the page "${page.title}"`;
  const shown = page.titles?.length ? page.titles.map((t) => `"${t}"`).join(", ") : "no titled window";
  return `error: ${app} was asked to open ${target.url}, but no page for it appeared (its windows show ${shown}). ` +
    "Do not say it is open, and do not guess another address: check the app name, use search with the user's words, or say what went wrong.";
}
