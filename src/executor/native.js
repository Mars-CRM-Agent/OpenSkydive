// OpenSkydive's native executor: talks to the macOS (native/) or Windows (native-win/) helper over
// JSON lines (docs/native-executor.md, docs/windows-executor.md). Same methods as OpenSkydiveExecutor.
// Both helpers serve overlapping requests per app (`concurrent`), keyed by process (`laneKey`).
import { NativeClient, ConnectionLost } from "./native/client.js";
import { DEFAULT_SOCKET, findHelper, helperCandidates, launchHelper } from "./native/helper.js";
import { drawFront } from "./pen.js";
import { canvasClick, clickNote, keyAfterFrontClick } from "./canvas-click.js";
import { drawFrontWin, raiseWin } from "./pen-win.js";
import { CdpBridge } from "./cdp.js";
import { AppNames } from "./native/apps.js";
import { scaleDown, scaleBoxes } from "./native/scale.js";
import { Quits } from "./native/quits.js";
import { replaceStale } from "./native/fresh.js";
import { Bindings, bindScope } from "./native/bind.js";
import { noteHelper, launchHint } from "./native/launch-status.js";
import { platform } from "../platform/index.js";
import { WindowRows, axRead } from "./native/winrows.js";
import { actionResult, fromHelperReply } from "../action-result.js";

const READS = new Set(["ax", "frame", "hash", "window", "element"]);
const ACTIONS = new Set(["click", "type", "key", "drag", "scroll"]);
const NO_LAUNCH = new Set(["pid", "reset", "quit"]);
const PID_TTL_MS = 10000;

export class NativeExecutor {
  constructor({ socket = DEFAULT_SOCKET, nativeApp, timeoutMs = 30000, launchWaitMs = 15000 } = {}, log = () => {}, deps = {}) {
    this.log = log;
    this.timeoutMs = timeoutMs;
    const os = deps.platform ?? platform; // tests take the other system's path
    this.canDraw = deps.draw ?? os.draw;
    this.pen = deps.pen ?? (os.name === "win32" ? drawFrontWin : drawFront);
    this.canvasClick = deps.canvasClick !== undefined ? deps.canvasClick : (os.name === "darwin" ? canvasClick : null); // canvas-click.js
    // Windows: open_app front: true raises the running app's window (macOS activates the app itself).
    if (os.name === "win32" || deps.raiseWin) this.raise = async (app) => (deps.raiseWin ?? raiseWin)((await this.op("window", { app }, 15000)).windowId);
    this.sizes = new Map(); this.blanks = new Map(); // app -> size of the last frame; whether it was blank
    this.scales = new Map(); // app -> frame scale (DPI / 96), for CDP CSS pixel mapping
    this.windows = new Map(); // app -> window of the last frame captured ({x, y, width, height, id})
    this.bindings = new Bindings(); // app -> the window its ops go to (native/bind.js)
    this.cdp = deps.cdp !== undefined ? deps.cdp : (os.name === "win32" ? new CdpBridge(log, { identify: (app) => this.op("pid", { app }, 1000) }) : null);
    this.names = deps.names ?? new AppNames();
    this.readsWindows = true; this.winRows = os.name === "win32" ? new WindowRows() : null; // other windows (otherwins.js)
    this.dumps = new Map(); this.captureIds = new Map(); // app -> last AX dump; last capture_id
    this.supportsTokens = true;
    this.scaleDown = deps.scaleDown ?? scaleDown;
    // Both helpers answer requests on different apps at once (per-process gesture locks inside).
    this.concurrent = deps.concurrent ?? true;
    this.pids = new Map(); // app name -> {key, at}
    // Both helpers quit an app (the Windows one closes its windows with WM_CLOSE).
    this.canQuit = deps.canQuit ?? true; this.quitEscape = deps.quitEscape ?? os.name !== "win32"; // Escape retry: macOS only (quit.js)
    this.quits = deps.quits ?? new Quits();
    this.found = new Map(); this.lastActions = new Map(); // app -> Start menu id; last ActionResult
    this.findApp = deps.findApp ?? os.findApp ?? null;
    this.client = deps.client ?? new NativeClient({
      path: socket, log, launchWaitMs,
      hint: () => launchHint(deps.host?.()), onLaunch: noteHelper, // #224: why a launch failed, for the error and /health
      // macOS: a helper older than its executable (the app was updated under it) is restarted.
      verify: deps.verify !== undefined ? deps.verify : (platform.name === "darwin" ? (c) => replaceStale(c, log) : null),
      launch: async () => {
        const app = (deps.findHelper ?? findHelper)(nativeApp);
        if (!app) throw new Error(`${platform.helperName} not found (looked in ${helperCandidates(nativeApp).join(", ")})`);
        this.log(`native: launching ${app}`);
        return (deps.launchHelper ?? ((p) => launchHelper(p, undefined, { socket })))(app);
      },
    });
  }

  // One op. Reads are retried once when the connection drops mid-call (the helper restarted);
  // actions are not, since the helper may already have performed them.
  async op(op, args = {}, timeoutMs = this.timeoutMs) {
    if (args.app && !NO_LAUNCH.has(op)) await this.notQuit(args.app);
    const name = args.app;
    if (name) args = { ...args, app: this.found.get(name) ?? (await this.names.resolve(name)) };
    const call = (a) => this.bindings.run(op, name, a, (b) => this.client.call(op, b, { timeoutMs }), READS.has(op));
    try {
      const r = await call(args);
      if (name && ACTIONS.has(op)) this.lastActions.set(name, fromHelperReply(op, r));
      return r;
    } catch (e) {
      // Windows: an app named as people say it ("剪映") or a headless helper exe ("codex.exe" -> MSIX AUMID) is found in the Start menu, then asked again.
      if (this.findApp && name && !NO_LAUNCH.has(op) && /no running app or program named|no window for/i.test(e.message)) return this.startMenu(op, args, name, timeoutMs, e);
      if (!(e instanceof ConnectionLost) || !READS.has(op)) throw e;
      this.log(`native: ${op} lost its connection; retrying once`);
      return call(args);
    }
  }
  // A new window of app was opened (by open_app with a file): the next read of that run binds it.
  unbind(app, scope) { if (scope === undefined) this.bindings.forget(app); else bindScope.run(scope, () => this.bindings.forget(app)); }

  // Throws when app was quit lately and is still not running, instead of letting the helper start it.
  notQuit(app) { return this.quits.check(app, async () => (await this.client.call("pid", { app: await this.names.resolve(app) }, { timeoutMs: 3000 })).pid); }

  // Quit app as its Quit menu command does; never launches or force-quits it. Resolves
  // {state: "quit" | "not-running" | "running", name?, waited_ms}; "running" means it is still up
  // after timeoutMs, most likely asking something first.
  async quit(app, timeoutMs = 5000) {
    if (!this.canQuit) throw new Error("quitting an app is not available on this platform yet");
    const r = await this.op("quit", { app, timeout_ms: timeoutMs }, timeoutMs + 5000);
    if (r.state !== "running") {
      this.quits.remember(app, r.name);
      this.pids.delete(String(app)); this.bindings.forget(app);
      this.dumps.delete(app);
      this.captureIds.delete(app);
    }
    return { ...r, waited_ms: timeoutMs };
  }

  // Start menu lookup for `name` (Windows); retries once if an elevated updater settles first.
  async startMenu(op, args, name, timeoutMs, err) {
    this.found.delete(name);
    const id = await this.findApp(name);
    if (!id) throw err;
    const image = /\.exe$/i.test(id) ? id.split(/[\\/]/).pop() : id;
    this.found.set(name, image);
    this.log(`native: ${name} is ${id} (Start menu)`);
    try {
      return await this.client.call(op, { ...args, app: id }, { timeoutMs: Math.max(timeoutMs, 20000) });
    } catch (e) {
      if (image === id || !/permission: elevated|started but showed no window/.test(e.message)) throw e;
      await new Promise((ok) => setTimeout(ok, this.settleMs ?? 3000));
      return this.client.call(op, { ...args, app: image }, { timeoutMs });
    }
  }

  // The AX text of app; window: another window of it by title, for looking only (native/winrows.js).
  async ax(app, full = true, window = null) { return axRead(this, app, full, window); }
  lastCaptureId(app) { return this.captureIds.get(app) ?? null; }

  // maxWidth caps the frame's width; format "jpeg" encodes in-memory in the helper (no sips fork).
  async frame(app, { maxWidth, format, quality } = {}) { return (await this.capture(app, false, maxWidth, format, quality)).png; }

  // One frame plus its on-device OCR (Apple Vision): {png, width, height, window, text: [{text, x, y,
  // width, height, confidence}]} in the frame's pixels, which coordinate input then takes.
  async screenText(app, { maxWidth } = {}) { return this.capture(app, true, maxWidth); }

  async capture(app, ocr = false, maxWidth, format, quality) {
    const r = await this.op("frame", { app, ...(ocr && { ocr }), ...(maxWidth && { max_width: maxWidth }), ...(format && { format }), ...(quality != null && { quality }) });
    let png = Buffer.from(r.png, "base64");
    // A helper built before max_width returns the full frame: scale it here.
    if (maxWidth && r.width > maxWidth) {
      png = await this.scaleDown(png, maxWidth);
      r.height = Math.round((r.height * maxWidth) / r.width);
      r.text &&= scaleBoxes(r.text, maxWidth / r.width);
      r.width = maxWidth;
    }
    this.blanks.set(app, r.blank === true); // the window showed nothing below its title bar (docs/windows-executor.md)
    if (r.width && r.height) this.sizes.set(app, { width: r.width, height: r.height });
    if (r.scale) this.scales.set(app, r.scale);
    if (r.window) this.windows.set(app, r.window);
    return { png, width: r.width, height: r.height, window: r.window, text: r.text ?? [] };
  }

  // Size of the last frame captured for app (the space of coordinates a model saw), or null.
  lastSize(app) { return this.sizes.get(app) ?? null; }
  lastBlank(app) { return this.blanks.get(app) ?? false; }

  async hash(app) { return String((await this.op("hash", { app })).hash); }

  // Pixels refer to the last captured window so coordinate input never lands on a different window.
  measured(app, point) {
    const w = Array.isArray(point) ? this.windows.get(app) : null;
    const size = this.lastSize(app);
    return w?.id && size ? { window: w.id, size } : {};
  }

  takeLastAction(app) { const r = this.lastActions.get(app) ?? null; this.lastActions.delete(app); return r; }
  async viaCdp(op, args) {
    const ok = this.cdp ? await this.cdp.tryOp(op, args, { scale: this.scales.get(args.app) }) : null;
    if (ok && args.app) this.lastActions.set(args.app, actionResult({ effect: "unverifiable", route: "cdp" }));
    return ok;
  }

  async click(app, target, opts = {}) {
    const { button, count, holdMs, modifiers, captureId } = opts;
    const row = this.winRows?.pick(this.bindings, app, target); if (row) return row; // another window (winrows.js)
    if (await this.viaCdp("click", { app, target, button, count, modifiers })) return "ok";
    const send = async () => { const r = await this.op("click", { app, target, ...(button && { button }), ...(count && { count }), ...(holdMs != null && { hold_ms: holdMs }), ...(modifiers && { modifiers }), ...(opts.option != null && { option: opts.option }), ...(captureId && { capture_id: captureId }), ...this.measured(app, target) }); return clickNote(r, target); };
    return this.canvasClick ? this.canvasClick(this, app, target, opts, send) : send();
  }

  async type(app, text) { this.winRows?.guard(this.bindings, app, "typed"); if (await this.viaCdp("type", { app, text })) return "ok"; await this.op("type", { app, text }, Math.max(this.timeoutMs, 50 * text.length)); return "ok"; }
  async typeTarget(app) { return this.op("typetarget", { app }, 5000); } // where text would go, read without typing (src/chatguard.js)
  async key(app, key, repeat) { this.winRows?.guard(this.bindings, app, "pressed"); if (await this.viaCdp("key", { app, key })) return "ok"; const r = await this.op("key", { app, key, ...(repeat > 1 && { repeat }) }); return repeat > 1 ? (r?.pressed ?? 1) : (this.canvasClick && (await keyAfterFrontClick(this, app, key, r))) || "ok"; }
  async drag(app, from, to, { modifiers } = {}) { if (await this.viaCdp("drag", { app, from, to, modifiers })) return "ok"; await this.op("drag", { app, from, to, ...(modifiers && { modifiers }), ...this.measured(app, from) }); return "ok"; }

  // Polylines: each segment is one background drag. Returns the number of segments drawn.
  async strokes(app, lines) {
    let n = 0;
    for (const l of lines) for (let i = 1; i < l.length; i++) { await this.drag(app, l[i - 1], l[i]); n++; }
    return String(n);
  }

  async scroll(app, target, direction = "down", pages = 1, { captureId } = {}) { if (await this.viaCdp("scroll", { app, target, direction, pages })) return "ok"; await this.op("scroll", { app, target, direction, pages, ...(captureId && { capture_id: captureId }), ...this.measured(app, target) }); return "ok"; }

  // Main window in global screen points, or null (same shape as window.js).
  async windowFrame(app) {
    try {
      const r = await this.op("window", { app }, 5000);
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    } catch {
      return null;
    }
  }

  // Centre of an element in global screen points: `want` is an AX index, {index}, or a parsed AX
  // line ({id, text, label}, axframe.js parseAxLine). Null when the helper cannot find it.
  async elementCentre(app, want) {
    const index = typeof want === "number" ? want : want?.index;
    const args = Number.isInteger(index) ? { app, index } : { app, want: { id: want?.id, text: want?.text } };
    if (args.want && !args.want.id && !args.want.text) return null;
    try {
      const r = await this.op("element", args, 3000);
      return { point: [r.x, r.y], label: want?.label ?? r.label };
    } catch {
      return null;
    }
  }

  // Read an element's live label by exact or prefix match, falling back to the last AX dump's index.
  async elementLabel(app, text) {
    try {
      const r = await this.op("element", { app, want: { text } }, 3000);
      if (r.label && r.label !== text) return r.label;
    } catch { /* not found by its label */ }
    if (!this.dumps.has(app)) await this.ax(app).catch(() => null);
    const keys = [`Description: ${text}`, `Value: ${text}`];
    const line = (this.dumps.get(app) ?? "").split("\n").find((l) => keys.some((k) => l.includes(k)));
    const index = Number(line?.trim().split(" ")[0]);
    if (!Number.isInteger(index)) return null;
    try { return (await this.op("element", { app, index }, 3000)).label ?? null; } catch { return null; }
  }

  // Click the centre of the element whose id or text contains `text` (no tree dump).
  async clickText(app, text) {
    const c = await this.elementCentre(app, { text });
    if (!c) throw new Error(`no element "${text}" in ${app}`);
    return this.clickPoint(app, c.point);
  }
  // clickPoint / dragPoints: global screen points; the window's own point size is the coordinate space.
  async clickPoint(app, point) {
    const w = await this.op("window", { app }, 5000);
    await this.op("click", { app, target: [point[0] - w.x, point[1] - w.y], window: w.windowId, size: { width: w.width, height: w.height } });
    return "ok";
  }
  async dragPoints(app, from, to, { modifiers } = {}) {
    const w = await this.op("window", { app }, 5000);
    const rel = (p) => [p[0] - w.x, p[1] - w.y];
    await this.op("drag", { app, from: rel(from), to: rel(to), window: w.windowId, size: { width: w.width, height: w.height }, ...(modifiers && { modifiers }) });
    return "ok";
  }

  // Drawing on a canvas (PencilKit on macOS, Paint on Windows) needs real mouse input in the foreground,
  // which the helper never does: pen.js / pen-win.js draw (the one place that takes the front), in
  // pixels of the last frame captured.
  async drawFront(app, lines, signal) {
    if (!this.canDraw) throw new Error("drawing is not available on this platform; nothing was drawn");
    if (!this.lastSize(app)) await this.frame(app);
    const size = this.lastSize(app);
    if (!size) throw new Error(`no window of ${app} to draw in`);
    await this.reset();
    // The window the model saw: a second window (a note opened on its own) is drawn in, not the largest.
    return this.pen(app, lines, { size, window: this.windows.get(app) ?? (await this.windowFrame(app)), signal });
  }

  // The lane of an app: its running process, so a name, a bundle id and a path of one app share a
  // lane. An app that is not running, or a helper without the pid op, keys on the name.
  async laneKey(app) {
    const name = String(app);
    const hit = this.pids.get(name);
    if (hit && Date.now() - hit.at < PID_TTL_MS) return hit.key;
    let key = name.toLowerCase();
    try {
      // The Start menu's name for it (startMenu): asked as "Word", every Windows call's lookup failed and cost ~2 s.
      const { pid } = await this.client.call("pid", { app: this.found.get(name) ?? (await this.names.resolve(name)) }, { timeoutMs: 3000 });
      if (pid > 0) {
        key = `pid:${pid}`;
        this.pids.set(name, { key, at: Date.now() });
      }
    } catch { /* an older helper or a name it does not know */ }
    return key;
  }

  // End of a request: drop the helper's element and window bindings, of `app` only when given (other
  // apps' requests may still run). Never launches the helper.
  async reset(app) {
    if (!this.client.connected) return;
    try {
      const args = app ? { app: await this.names.resolve(app) } : {};
      await this.client.call("reset", args, { timeoutMs: 5000, launch: false });
    } catch (e) {
      this.log(`native: reset failed: ${e.message}`);
    }
  }

  async close() {
    this.cdp?.close();
    await this.reset();
    this.client.close();
    this.log("native: closed");
  }
}
