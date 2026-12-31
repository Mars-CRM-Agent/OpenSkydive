// The direct web route (founder 2026-12-22, "参考 agent-browser 直接打开"): when a Chromium browser that is on
// (browsers.js) has its DevTools port open, OpenSkydive works on the page itself over CDP instead of screen
// coordinates: it finds an element by its accessible name or text in the DOM, clicks its centre with CDP mouse
// events, inserts text into the focused element, and draws numbered element boxes for point shots (point/web.js).
// The port comes from OPENSKYDIVE_BROWSER_CDP ("chrome=9222,edge=9333") or the browser's own DevToolsActivePort
// file (written when remote debugging is on, e.g. chrome://inspect/#remote-debugging or --remote-debugging-port).
// Loopback only (cdp-ws.js). Safari, Firefox and a browser without the port return null, and the caller falls back
// to the native route. Only the idea and the protocol come from agent-browser; nothing depends on Mars gateways.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { inspectPage } from "./dom.js";
import { observePage } from "./observe.js";
import { setTimeout as delay } from "node:timers/promises";
import { CdpSocket, httpJson } from "./cdp-ws.js";

// User data dirs per browser id (browsers.js), macOS under ~/Library/Application Support, Windows under %LOCALAPPDATA%.
const DIRS = {
  chrome: ["Google/Chrome", "Google\\Chrome\\User Data"], edge: ["Microsoft Edge", "Microsoft\\Edge\\User Data"],
  brave: ["BraveSoftware/Brave-Browser", "BraveSoftware\\Brave-Browser\\User Data"], chromium: ["Chromium", "Chromium\\User Data"],
  vivaldi: ["Vivaldi", "Vivaldi\\User Data"], arc: ["Arc/User Data", null], opera: ["com.operasoftware.Opera", null],
};

export function envPorts(raw = process.env.OPENSKYDIVE_BROWSER_CDP ?? "") {
  const m = new Map();
  for (const part of raw.split(",")) { const [k, v] = part.split("=").map((s) => s?.trim()); if (k && Number(v) > 0) m.set(k, Number(v)); }
  return m;
}

// {port, path} from DevToolsActivePort ("<port>\n/devtools/browser/<id>"), or null.
export function activePort(id, { os = process.platform, env = process.env, read = (f) => readFileSync(f, "utf8") } = {}) {
  const d = DIRS[id]?.[os === "win32" ? 1 : 0];
  if (!d) return null;
  const root = os === "win32" ? env.LOCALAPPDATA : join(homedir(), "Library", "Application Support");
  if (!root) return null;
  try {
    const [port, path] = read(join(root, d, "DevToolsActivePort")).split(/\r?\n/);
    return Number(port) > 0 ? { port: Number(port), path: path?.trim() || null } : null;
  } catch { return null; }
}

// Where the page's viewport sits on screen, in screen points: window position plus the browser's top chrome.
const VIEWPORT = `() => ({ x: window.screenX + (window.outerWidth - window.innerWidth) / 2, y: window.screenY + window.outerHeight - window.innerHeight, dpr: window.devicePixelRatio || 1, url: location.href })`;

// BOXES draws numbered element boxes with a note over the page (removed after the screenshot).
const BOXES = `(marks) => {
  const host = document.createElement("div");
  host.id = "__osd_marks";
  host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
  for (const m of marks) {
    const [x, y, w, h] = m.rect;
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;border:3px solid #ff3b30;border-radius:6px;box-shadow:0 0 0 2px rgba(255,255,255,.85)";
    Object.assign(box.style, { left: (x - 4) + "px", top: (y - 4) + "px", width: (w + 2) + "px", height: (h + 2) + "px" });
    const tag = document.createElement("div");
    tag.textContent = m.note ? m.n + "  " + m.note : String(m.n);
    tag.style.cssText = "position:fixed;background:#ff3b30;color:#fff;font:600 13px -apple-system,Segoe UI,sans-serif;padding:2px 7px;border-radius:9px;max-width:420px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
    Object.assign(tag.style, { left: Math.max(0, x - 4) + "px", top: Math.max(0, y - 26) + "px" });
    host.append(box, tag);
  }
  document.documentElement.append(host);
  return true;
}`;

export class ElementBlocked extends Error {
  constructor(reason) {
    super("Web element not clicked: " + reason);
    this.code = reason === "disabled" ? "disabled" : "blocked";
  }
}

export class WebPage {
  constructor(ws, sessionId = null) { this.ws = ws; this.sessionId = sessionId; }
  observe(listener) { return observePage(this, listener); }
  send(m, p = {}, t = 8000) { return this.ws.send(m, p, t, this.sessionId ?? undefined); }
  async call(fn, ...args) {
    const r = await this.send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
    if (r?.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.text ?? "error"}`);
    return r?.result?.value ?? null;
  }
  async clickAt(x, y) {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", { type, x, y, ...(type !== "mouseMoved" && { button: "left", clickCount: 1 }) });
    }
  }
  // Click the element named `text`: {label, tag} or null when the page has none.
  async clickText(text) {
    let previous, first;
    let until = Date.now() + 1800;
    do {
      const hit = await this.call(inspectPage, text, null, !first, process.platform === "darwin");
      if (!hit && !first) return null;
      if (hit?.blocked) throw new ElementBlocked(hit.blocked);
      // Chromium can acknowledge mouse input without delivering it before a background tab's first frame.
      // Discard the single pixel. Capture is best effort and must never route a click to the native fallback.
      if (process.platform === "darwin" && !first && hit.needsPaint) {
        first = hit;
        await this.send("Page.captureScreenshot", {
          format: "png", clip: { x: 0, y: 0, width: 1, height: 1, scale: 1 },
        }, 1500).catch(() => {});
        until = Date.now() + 1800;
        continue;
      }
      first ??= hit;
      const same = hit && hit.tag === first.tag && hit.label.replace(/\d+/g, "#") === first.label.replace(/\d+/g, "#");
      // Allow small pulses, bounded by the smaller side. Both samples must hit the named control.
      const tolerance = same && Math.min(2, hit.rect[2] / 8, hit.rect[3] / 8);
      if (same && !hit.covered && previous && !previous.covered && hit.label === previous.label &&
          hit.rect.every((v, i) => Math.abs(v - previous.rect[i]) <= tolerance)) {
        await this.clickAt(hit.x, hit.y);
        return hit;
      }
      previous = same ? hit : null;
      await delay(60);
    } while (Date.now() < until);
    throw new ElementBlocked("obscured or moving");
  }
  async insertText(text) { await this.send("Input.insertText", { text }); }
  viewport() { return this.call(VIEWPORT); }
  elementAt(x, y) { return this.call(inspectPage, null, [x, y]); }
  // A PNG of the page with numbered boxes (marks: [{n, rect, note}]), as a Buffer.
  async markedShot(marks) {
    // On Windows a hidden page can stop producing frames while the overlay is changing.
    // Keep frames flowing on this session only, without selecting or focusing the tab.
    const hidden = process.platform === "win32" && await this.call(() => document.hidden);
    let streaming = false;
    try {
      if (hidden) {
        await this.send("Page.startScreencast", { format: "png" }, 3000);
        streaming = true;
      }
      await this.call(BOXES, marks);
      return Buffer.from((await this.send("Page.captureScreenshot", { format: "png" }, 15000)).data, "base64");
    } finally {
      if (streaming) await this.send("Page.stopScreencast", {}, 3000).catch(() => {});
      await this.call(`() => document.getElementById("__osd_marks")?.remove()`).catch(() => {});
    }
  }
  close() { this.ws.close(); }
}

// Leased pages (the agent-browser idea, built in): a page OpenSkydive opened itself in a background tab, so it never
// takes focus. Later element actions on that browser go to the leased page first. A lease ends when its tab closes
// or the next page is opened; the tab itself stays so the user sees the result (a lease is only OpenSkydive's claim).
const leases = new Map(); // browser id -> targetId
export const forgetLeases = () => leases.clear();

// Where to reach browser `id`: an endpoint the caller already holds (a gateway lease's http endpoint, which lists and
// creates only its own pages), else the browser's own port. {base, path}: base is the HTTP root, path the browser socket.
const portOf = (id, ports, active, endpoint) => {
  if (endpoint) return { base: String(endpoint).replace(/\/$/, ""), path: null };
  const p = ports.get(id) ? { port: ports.get(id), path: null } : active(id);
  return p ? { base: `http://127.0.0.1:${p.port}`, path: p.path, port: p.port } : null;
};

// A socket to the browser itself: /json/version's URL, else DevToolsActivePort's path.
async function browserSocket(found, connect, json) {
  let url = null;
  try { url = (await json(`${found.base}/json/version`, 1500))?.webSocketDebuggerUrl ?? null; } catch { /* no HTTP list */ }
  url ??= found.path && found.port ? `ws://127.0.0.1:${found.port}${found.path}` : null;
  if (!url) return null;
  const ws = connect(url);
  await ws.connect();
  return ws;
}

// Opens url in a background tab of browser `id` and waits up to timeoutMs for its title: {title, url} or null
// when there is no DevTools port. A null title means the tab opened but the page failed.
export async function openBackground(id, url, { endpoint = null, ports = envPorts(), active = activePort, connect = (u) => new CdpSocket(u), json = httpJson, timeoutMs = 15000, signal, sleep = (ms) => delay(ms, undefined, { signal }) } = {}) {
  const found = portOf(id, ports, active, endpoint);
  if (!found) return null;
  const ws = await browserSocket(found, connect, json).catch(() => null);
  if (!ws) return null;
  let created = false;
  const stop = () => ws.close();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    signal?.throwIfAborted();
    const { targetId } = await ws.send("Target.createTarget", { url, background: true }, 5000);
    created = true;
    leases.set(id, targetId);
    const { sessionId } = await ws.send("Target.attachToTarget", { targetId, flatten: true }, 3000);
    const end = Date.now() + timeoutMs;
    for (;;) {
      signal?.throwIfAborted();
      const { targetInfo: t } = await ws.send("Target.getTargetInfo", { targetId }, 3000);
      // A network error can report the requested URL and a plausible title. Only the
      // committed main frame distinguishes that error page from a real document.
      if (t.title && t.title !== t.url && /^https?:\/\//i.test(t.url)) {
        const { frameTree: { frame } } = await ws.send("Page.getFrameTree", {}, 3000, sessionId);
        if (frame.unreachableUrl || /^chrome-error:/.test(frame.url)) return { title: null, url: t.url };
        if (/^https?:\/\//i.test(frame.url)) return { title: t.title, url: t.url };
      }
      if (Date.now() >= end) return { title: null, url: t.url };
      await sleep(300);
    }
  } catch (err) {
    signal?.throwIfAborted();
    // Falling back to the OS after creation would open the same address twice.
    if (!created) throw err;
    return { title: null, url };
  } finally {
    signal?.removeEventListener("abort", stop);
    ws.close();
  }
}

// The page of browser `id` over CDP (its leased page first, else the front page), or null when the browser has
// no open DevTools port.
export async function openPage(id, { endpoint = null, ports = envPorts(), active = activePort, connect = (u) => new CdpSocket(u), json = httpJson } = {}) {
  const found = portOf(id, ports, active, endpoint);
  if (!found) return null;
  const lease = leases.get(id);
  // The HTTP list first (a browser started with --remote-debugging-port); else the browser socket and an attached target.
  try {
    const list = await json(`${found.base}/json/list`, 1500);
    const pages = list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl && !/^(devtools|chrome-extension):/.test(t.url));
    if (lease && !pages.some((t) => t.id === lease)) leases.delete(id); // the user closed it
    const page = pages.find((t) => t.id === leases.get(id)) ?? pages[0];
    if (page) { const ws = connect(page.webSocketDebuggerUrl); await ws.connect(); return new WebPage(ws); }
  } catch { /* fall through to the browser socket */ }
  const ws = await browserSocket(found, connect, json);
  if (!ws) return null;
  try {
    const { targetInfos } = await ws.send("Target.getTargets", {}, 3000);
    const pages = targetInfos.filter((x) => x.type === "page" && !/^(devtools|chrome-extension|chrome):/.test(x.url));
    const t = pages.find((x) => x.targetId === leases.get(id)) ?? pages[0];
    if (!t) { ws.close(); return null; }
    const { sessionId } = await ws.send("Target.attachToTarget", { targetId: t.targetId, flatten: true }, 5000);
    await ws.send("Inspector.enable", {}, 3000, sessionId);
    return new WebPage(ws, sessionId);
  } catch (e) { ws.close(); throw e; }
}
