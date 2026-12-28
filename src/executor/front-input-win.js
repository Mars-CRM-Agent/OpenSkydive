// The foreground route on Windows (keyguard.js: WeChat): the same FrontSession as on macOS
// (front-input.js), with the window brought up, checked, clicked, typed and keyed by one PowerShell
// process per plan (front-ps-win.js) instead of JXA. The helper never takes the foreground
// (docs/windows-executor.md), so, as pen-win.js draws, this runs in the service. One process serves
// the whole plan: starting PowerShell and compiling its C# costs a second or more, too much per step.
import { spawn as nodeSpawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardedApp } from "../keyguard.js";
import { FrontSession } from "./front-input.js";
import { FRONT_PS } from "./front-ps-win.js";
import { parseKeyWin } from "./keyname-win.js";

const START_MS = 30_000; // the first answer includes compiling the C#
const STEP_MS = 20_000;

// Non-ASCII as \u escapes: the request line stays ASCII whatever the console's input code page.
export const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

// One driver process: call() sends a request and resolves its answer (answers come in order).
export class FrontDriver {
  constructor({ spawn = nodeSpawn } = {}) {
    this.dir = mkdtempSync(join(tmpdir(), "osd-front-"));
    const script = join(this.dir, "front.ps1");
    writeFileSync(script, `\ufeff${FRONT_PS}`); // a BOM: Windows PowerShell reads a file without one as ANSI
    this.child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Sta", "-ExecutionPolicy", "Bypass", "-File", script],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.waiting = [];
    this.buf = "";
    this.err = "";
    this.calls = 0;
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (d) => this.read(d));
    this.child.stderr?.on("data", (d) => { this.err = (this.err + d).slice(-2000); });
    this.child.on("exit", () => this.fail(new Error(`foreground driver exited${this.err.trim() ? `: ${this.err.trim().slice(0, 400)}` : ""}`)));
    this.child.on("error", (e) => this.fail(e));
  }

  read(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line.startsWith("{")) continue;
      const w = this.waiting.shift();
      if (!w) continue;
      clearTimeout(w.timer);
      let r;
      try { r = JSON.parse(line); } catch { w.fail(new Error(`foreground driver: bad answer ${line.slice(0, 200)}`)); continue; }
      if (r.ok) w.ok(r); else w.fail(new Error(r.error || "foreground driver failed"));
    }
  }

  fail(e) {
    this.dead = this.dead ?? e;
    for (const w of this.waiting.splice(0)) { clearTimeout(w.timer); w.fail(e); }
  }

  call(req) {
    if (this.dead) return Promise.reject(this.dead);
    const ms = this.calls++ === 0 ? START_MS : STEP_MS;
    return new Promise((ok, fail) => {
      const w = { ok, fail };
      w.timer = setTimeout(() => { this.close(); fail(new Error(`foreground driver: no answer to ${req.op} in ${ms / 1000} s`)); }, ms);
      this.waiting.push(w);
      this.child.stdin.write(`${asciiJson(req)}\n`);
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.child.stdin.end(); } catch { /* gone */ }
    setTimeout(() => { try { this.child.kill(); } catch { /* gone */ } }, 2000).unref?.();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

// FrontSession's deps over a driver, aimed at one window (hwnd). The front window is compared by
// handle; restore() resolves false when the previous window could not be given back (an elevated one).
export function winDeps(driver, hwnd, check) {
  const raise = async (h) => (await driver.call({ op: "raise", hwnd: h })).frame ?? null;
  return {
    bringUp: (_app, id) => raise(id ?? hwnd),
    stillUp: async (_app, frame) => {
      const r = await driver.call({ op: "still", hwnd });
      return !!r.frame && ["x", "y", "width", "height"].every((k) => Math.abs(r.frame[k] - frame[k]) < 1);
    },
    frontApp: () => driver.call({ op: "front" }),
    pointerAt: () => driver.call({ op: "point" }),
    movePointer: (p) => driver.call({ op: "move", x: p.x, y: p.y }),
    restore: async (was) => (!was?.hwnd || was.hwnd === hwnd ? true : !!(await raise(was.hwnd))),
    parseKey: parseKeyWin,
    post: async (mode, _pid, arg) => {
      if (mode === "click") { const [x, y] = JSON.parse(arg); return (await driver.call({ op: "click", hwnd, x, y })).result; }
      if (mode === "keys") return (await driver.call({ op: "keys", hwnd, keys: JSON.parse(arg) })).result;
      if (mode === "paste") return (await driver.call({ op: "paste", hwnd, text: arg })).result;
      throw new Error(`unknown mode ${mode}`);
    },
    ...(check ? { check } : {}),
  };
}

class WinFrontSession extends FrontSession {
  async start() {
    try { return await super.start(); } catch (e) { this.driver.close(); throw e; }
  }

  async end() {
    try { await super.end(); } finally { this.driver.close(); }
  }
}

// A started session on `window` ({id: HWND, ...}, the window of the last frame, whose size `size` is).
// With `title` the session drives that window and checks before every input that it still has it.
export async function winFrontSession(app, { size, window, title, driver = new FrontDriver() } = {}) {
  const q = JSON.stringify;
  const check = title ? async () => {
    const r = await driver.call({ op: "title", hwnd: window.id });
    if (!r.alive || r.title !== title) throw new Error(`the ${app} window is no longer titled ${q(title)}; nothing more was sent`);
  } : null;
  const s = new WinFrontSession(app, { size, window, deps: winDeps(driver, window.id, check) });
  s.driver = driver;
  return s.start();
}

// The process image names an app goes by (WeChat 4.x is Weixin.exe, 3.x WeChat.exe).
export function imageNames(app) {
  if (guardedApp(app) === "WeChat") return ["Weixin", "WeChat"];
  return [String(app).split(/[\\/]/).filter(Boolean).pop()?.replace(/\.exe$/i, "") ?? ""].filter(Boolean);
}

// [{id, title, onscreen, capturable, x, y, width, height}] of the app's titled top-level windows, as
// wintitles.js lists them on macOS; capturable is false for a window excluded from screen capture.
export async function winAppWindows(app, { driver } = {}) {
  const own = !driver;
  const d = driver ?? new FrontDriver();
  try { return (await d.call({ op: "windows", names: imageNames(app) })).windows ?? []; } catch { return []; } finally { if (own) d.close(); }
}
