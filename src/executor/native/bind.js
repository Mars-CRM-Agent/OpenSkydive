// Window binding (Windows helper): which window of an app a run is working in. The helper names the
// window a read used (`bound`); later ops on that app carry it (`bind`), so a second window of the
// same app (File Explorer folder windows in separate explorer.exe processes) never takes the keys.
// When the bound window closed, a read looks again (and binds what it finds, which the caller then
// sees); an action fails, so it never lands in a window nobody looked at. Helpers that send no
// `bound` (macOS, older Windows helpers) are unaffected.
const BINDABLE = new Set(["ax", "frame", "hash", "window", "element", "typetarget", "click", "drag", "scroll", "type", "key"]);
const GONE = /bound window -?\d+ .*is gone/;

export class Bindings {
  constructor() { this.ids = new Map(); } // app as the caller named it -> {window, pid}

  args(op, app, args) {
    const id = app && BINDABLE.has(op) ? this.ids.get(app) : undefined;
    return id === undefined ? args : { ...args, bind: id };
  }

  learn(app, reply) {
    const b = reply?.bound;
    if (app && Number.isInteger(b?.window) && Number.isInteger(b?.pid)) this.ids.set(app, { window: b.window, pid: b.pid });
    return reply;
  }

  // One op through send(args): carries the binding and learns the window used. A bound window that
  // closed is forgotten; a read (`read`) then looks again, an action throws.
  async run(op, app, args, send, read) {
    try { return this.learn(app, await send(this.args(op, app, args))); } catch (e) {
      if (!Bindings.gone(e)) throw e;
      this.forget(app);
      if (!read) throw e;
      return this.learn(app, await send(args));
    }
  }

  forget(app) { if (app === undefined) this.ids.clear(); else this.ids.delete(app); }

  static gone(e) { return GONE.test(e?.message ?? ""); }
}
