// Window binding (Windows helper): which window of an app a run is working in. The helper names the
// window a read used (`bound`); later ops on that app carry it (`bind`), so a second window of the
// same app (File Explorer folder windows in separate explorer.exe processes) never takes the keys.
// - A bound window that closed: a read looks again (and binds what it finds, which the caller then
//   sees); an action fails, so it never lands in a window nobody looked at.
// - The run's own action opened another window of the same kind (Ctrl+N, "open in new window"):
//   reads list those windows front first (`windows`), so the first read after the action follows the
//   front one if it was not there before the action, and its header line says so. A window that was
//   already open (another folder the user has in front) is never followed.
// - Bindings belong to one run: Runtime.run sets the scope (the MCP session, or the built-in agent's
//   run), so another run starts unbound and never clears them; one unused for IDLE_MS is dropped.
// Helpers that send no `bound` (macOS, older Windows helpers) are unaffected.
import { AsyncLocalStorage } from "node:async_hooks";

const BINDABLE = new Set(["ax", "frame", "hash", "window", "element", "typetarget", "click", "drag", "scroll", "type", "key"]);
const GONE = /bound window -?\d+ .*is gone/;
const IDLE_MS = 10 * 60_000;
const ref = (b) => (Number.isInteger(b?.window) && Number.isInteger(b?.pid) ? { window: b.window, pid: b.pid } : null);

export const bindScope = new AsyncLocalStorage(); // the run a request belongs to (tools.js Runtime.run)

export class Bindings {
  constructor() {
    this.ids = new Map(); // scope + app as the caller named it -> {window, pid, windows, before, at, followed}
    this.now = Date.now;
  }

  key(app) { return `${bindScope.getStore() ?? ""}\u0000${app}`; }

  get(app) {
    const k = this.key(app), b = this.ids.get(k);
    if (b && this.now() - b.at > IDLE_MS) { this.ids.delete(k); return undefined; }
    return b;
  }

  bound(app) { const b = app && this.get(app); return b ? { window: b.window, pid: b.pid } : undefined; }

  args(op, app, args) {
    const id = BINDABLE.has(op) ? this.bound(app) : undefined;
    return id === undefined ? args : { ...args, bind: id };
  }

  learn(app, reply, followed = false) {
    const id = app && ref(reply?.bound);
    if (!id) return reply;
    const old = this.get(app);
    const windows = Array.isArray(reply.windows) ? reply.windows.map(ref).filter(Boolean) : null;
    // `before` (the windows a read saw before this run's first action since) lasts until a read
    // lists windows again.
    this.ids.set(this.key(app), { ...id, windows: windows ?? old?.windows ?? null, before: windows ? null : old?.before ?? null, at: this.now() });
    if (followed && typeof reply.text === "string") reply.text = reply.text.replace(/^[^\n]*/, (l) => `${l} (a new window, opened by the last action: reads and input now go to it)`);
    return reply;
  }

  // The front window to follow after an action, when it appeared since then.
  follow(app, reply) {
    const b = this.get(app), front = ref(reply?.windows?.[0]);
    if (!b?.before || !front || front.window === b.window || b.before.some((w) => w.window === front.window)) return null;
    return front;
  }

  // One op through send(args): carries the binding and learns the window used. A bound window that
  // closed is forgotten; a read (`read`) then looks again, an action throws.
  async run(op, app, args, send, read) {
    const b = app && this.get(app);
    if (b && !read && BINDABLE.has(op) && !b.before && b.windows) b.before = b.windows;
    let reply;
    try { reply = await send(this.args(op, app, args)); } catch (e) {
      if (!Bindings.gone(e)) throw e;
      this.forget(app);
      if (!read) throw e;
      return this.learn(app, await send(args));
    }
    const next = read && this.follow(app, reply);
    if (next) return this.learn(app, await send({ ...args, bind: next }), true);
    if (b) b.at = this.now();
    return this.learn(app, reply);
  }

  forget(app) {
    if (app === undefined) { const s = this.key(""); for (const k of this.ids.keys()) if (k.startsWith(s)) this.ids.delete(k); }
    else this.ids.delete(this.key(app));
  }

  static gone(e) { return GONE.test(e?.message ?? ""); }
}
