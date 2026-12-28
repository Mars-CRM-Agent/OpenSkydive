// Foreground input on Windows for apps that must not get background events (keyguard.js: WeChat):
// the Windows side of front-input.js, with the same rules. The window the plan aims at comes to the
// front; every click, key and paste goes out with SendInput only after checking that the app still
// owns the foreground window (a click also that the window under the point is the app's); text goes
// in through the clipboard with one Ctrl+V; afterwards the clipboard, the cursor and the window that
// was in front come back. One PowerShell process (front-session-win-ps.js) serves the whole session.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FrontSession } from "./front-input.js";
import { sameFrame } from "./pen.js";
import { PS } from "./front-session-win-ps.js";

const OP_MS = 20000;
const MODS = { cmd: 0x11, command: 0x11, super: 0x11, meta: 0x11, ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, opt: 0x12, option: 0x12, win: 0x5b };
// Virtual-key codes; `true` marks an extended key (arrows and the navigation block).
const NAMED = {
  return: [0x0d], enter: [0x0d], kp_enter: [0x0d, true], tab: [0x09], space: [0x20], backspace: [0x08], delete: [0x2e, true],
  escape: [0x1b], esc: [0x1b], left: [0x25, true], up: [0x26, true], right: [0x27, true], down: [0x28, true], home: [0x24, true],
  end: [0x23, true], page_up: [0x21, true], prior: [0x21, true], page_down: [0x22, true], next: [0x22, true], insert: [0x2d, true],
};
for (let i = 1; i <= 12; i++) NAMED[`f${i}`] = [0x6f + i];

// An xdotool-style key spec -> [vk, extended, char, ...modifier vks]. `cmd` and `super` mean Ctrl,
// as on the helper's key op (docs/windows-executor.md), so plans written for a Mac keep working.
// A character key (vk 0) is mapped on the keyboard layout in use when it is pressed (VkKeyScan).
export function parseKeyWin(spec) {
  const parts = String(spec).split("+").map((s) => s.trim()).filter(Boolean);
  const token = parts.pop();
  if (!token) throw new Error("empty key spec");
  const mods = [];
  for (const m of parts) {
    const vk = MODS[m.toLowerCase()];
    if (!vk) throw new Error(`unknown modifier: ${m}`);
    if (!mods.includes(vk)) mods.push(vk);
  }
  const named = NAMED[token.toLowerCase()];
  if (named) return [named[0], named[1] ? 1 : 0, 0, ...mods];
  if (token.length !== 1 || token.charCodeAt(0) > 0x7e || token.charCodeAt(0) < 0x20) throw new Error(`unknown key: ${token}`);
  // A letter goes by its own key, so ctrl+A is Ctrl+Shift+A and ctrl+a is Ctrl+A, as on macOS.
  if (/[a-z0-9]/i.test(token)) {
    if (token !== token.toLowerCase() && !mods.includes(0x10)) mods.push(0x10);
    return [token.toUpperCase().charCodeAt(0), 0, 0, ...mods];
  }
  return [0, 0, token.charCodeAt(0), ...mods];
}

// One PowerShell process answering JSON lines. `spawnFn` replaces child_process.spawn in tests.
export class WinFrontDriver {
  constructor({ spawnFn = spawn } = {}) {
    this.dir = mkdtempSync(join(tmpdir(), "osd-front-"));
    const script = join(this.dir, "front.ps1");
    writeFileSync(script, `\ufeff${PS}`); // a BOM: Windows PowerShell reads a file without one as ANSI
    this.waiting = [];
    this.buf = "";
    this.child = spawnFn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Sta", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.err = "";
    this.child.stderr?.on("data", (d) => { this.err = (this.err + d).slice(-2000); });
    this.child.stdout.on("data", (d) => this.read(String(d)));
    this.child.on("exit", () => this.fail(new Error(`foreground input process ended${this.err ? `: ${this.err.trim().slice(0, 300)}` : ""}`)));
    this.child.on("error", (e) => this.fail(e));
    this.ready = this.next(60000); // Add-Type compiles the C# once
  }

  read(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line.startsWith("{")) continue;
      const w = this.waiting.shift();
      if (!w) continue;
      clearTimeout(w.timer);
      let r;
      try { r = JSON.parse(line); } catch { r = { error: `bad reply: ${line.slice(0, 200)}` }; }
      if (r.error) w.fail(new Error(r.error)); else w.ok(r);
    }
  }

  next(ms) {
    return new Promise((ok, fail) => {
      const w = { ok, fail };
      w.timer = setTimeout(() => { this.waiting = this.waiting.filter((v) => v !== w); fail(new Error("foreground input timed out")); this.close(); }, ms);
      this.waiting.push(w);
    });
  }

  fail(e) {
    this.dead = e;
    for (const w of this.waiting.splice(0)) { clearTimeout(w.timer); w.fail(e); }
  }

  async call(op, args = {}, ms = OP_MS) {
    await this.ready;
    if (this.dead) throw this.dead;
    const p = this.next(ms);
    this.child.stdin.write(`${JSON.stringify({ op, ...args })}\n`);
    return p;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.child.stdin.end(`${JSON.stringify({ op: "quit" })}\n`); } catch { /* gone */ }
    const t = setTimeout(() => { try { this.child.kill(); } catch { /* gone */ } }, 3000);
    t.unref?.();
    this.child.on("exit", () => { clearTimeout(t); rmSync(this.dir, { recursive: true, force: true }); });
    if (this.child.exitCode != null) rmSync(this.dir, { recursive: true, force: true });
  }
}

const shape = (r) => r?.frame && { x: r.frame.x, y: r.frame.y, width: r.frame.width, height: r.frame.height, pid: r.frame.pid, id: r.frame.id };

// FrontSession's deps over the driver. Windows come and go by HWND (`id`); post carries the pid
// FrontSession.send passes, which is the target process.
export function winDeps(drv) {
  return {
    frontApp: async () => drv.call("front"),
    pointerAt: async () => { const r = await drv.call("cursor"); return [r.x, r.y]; },
    movePointer: async (p) => drv.call("move", { x: Math.round(p[0]), y: Math.round(p[1]) }),
    bringUp: async (_app, id) => {
      if (!id) return null;
      const r = await drv.call("raise", { hwnd: id });
      return r.raised ? shape(r) : null;
    },
    stillUp: async (_app, frame, id) => {
      const r = await drv.call("still", { hwnd: id, pid: frame.pid });
      return !!r.up && sameFrame(shape(r), frame);
    },
    // false when the window that was in front did not come back (an elevated one cannot be raised from here).
    restore: async (was) => (was?.hwnd ? (await drv.call("raise", { hwnd: was.hwnd })).raised !== false : true),
    post: async (mode, pid, arg) => {
      if (mode === "click") { const [x, y] = JSON.parse(arg); return drv.call("click", { pid: Number(pid), x, y }); }
      if (mode === "keys") return drv.call("keys", { pid: Number(pid), keys: JSON.parse(arg) });
      if (mode === "paste") {
        const r = await drv.call("paste", { pid: Number(pid), text64: Buffer.from(arg, "utf8").toString("base64") }, 30000);
        if (/not restored/.test(r.result ?? "")) drv.clipboardLost = true;
        return r;
      }
      throw new Error(`unknown mode ${mode}`);
    },
  };
}

// One plan's foreground on Windows. `window` is {id: HWND, ...} of the window the plan aims at.
export class FrontSessionWin extends FrontSession {
  constructor(app, { size, window, deps = {}, driver } = {}) {
    const drv = driver ?? new WinFrontDriver();
    super(app, { size, window, deps: { ...winDeps(drv), ...deps } });
    this.drv = drv;
  }

  // A session that fails to start still gives the front and the cursor back, and ends its process.
  async start() {
    try { return await super.start(); } catch (e) { await this.end(); throw e; }
  }

  key(spec) { return this.send("keys", JSON.stringify([parseKeyWin(spec)]), `key ${spec}`); }

  get clipboardRestored() { return !this.drv.clipboardLost; }

  async send(mode, arg, what) {
    try { return await super.send(mode, arg, what); } catch (e) {
      const busy = /clipboard-busy:(\w+)(.*)/.exec(e.message);
      if (busy) throw new Error(`the clipboard stayed busy${busy[2]}, so the text was not ${busy[1] === "read" || busy[1] === "write" ? "sent" : "checked"}`);
      if (/input-refused/.test(e.message)) throw new Error(`Windows refused the input for the ${what} (a window running as administrator may be in front); it was not sent`);
      throw e;
    }
  }

  async end() {
    try {
      if (this.was && this.frame && this.was.pid === this.frame.pid) this.was = null; // the app was in front already
      await super.end();
    } finally { this.drv.close(); }
  }
}
