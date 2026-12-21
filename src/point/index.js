// Point shots: "this", "here", "这个" said while pointing becomes a picture (docs/point-shots.md).
// A shot is the display under the pointer with a numbered red ring where the pointer was, the words
// said with it as a caption, and a close-up crop; shots of one request gather in a batch folder with
// a Markdown note, and a batch can be forwarded to an Orca bot or terminal, to the model, or pasted
// into an app's input box (the one visible path, paste.js).
// Taking a shot never moves the pointer, never brings an app forward and never touches the keyboard.
// The command bar asks with early: the answer comes once the raw capture is on disk, so its live ring
// appears at once and is never in its own shot; the drawing finishes in the queue.
import { mkdirSync } from "node:fs";
import { PointStore } from "./store.js";
import { orcaCli, sendToModel, sendToOrca, sendToTerminal } from "./forward.js";
import { looseAppName, sendToApp } from "./paste.js";
import { remarkDarwin, shootDarwin } from "./shoot-darwin.js";
import { remarkWin32, shootWin32 } from "./shoot-win32.js";
import { longShotDarwin } from "./long-darwin.js";

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const platformShoot = (os = process.platform) => (os === "win32" ? shootWin32 : os === "darwin" ? shootDarwin : null);
const appKeysFor = (apps, name) => Object.entries(apps ?? {}).find(([k]) => k.toLowerCase() === String(name ?? "").toLowerCase())?.[1]?.keys ?? [];
export const platformLong = (os = process.platform) => (os === "darwin" ? longShotDarwin : null);
export const platformRemark = (os = process.platform) => (os === "win32" ? remarkWin32 : os === "darwin" ? remarkDarwin : null);

export class Points {
  // cfg: pointConfig() (config.js); vision: a Vision for model forwarding; shoot/send: test seams.
  constructor(cfg, { vision = null, shoot = platformShoot(), remark = platformRemark(), long = platformLong(), now, send = {}, log = () => {} } = {}) {
    this.cfg = cfg;
    this.vision = vision;
    this.brain = null; // () => the planner's ChatBrain or null, set by the service (http.js) for model forwarding
    this.shoot = shoot;
    this.remark = remark;
    this.long = long; // long (scrolling) shots of the window under the pointer, long-darwin.js
    this.send = { orca: send.orca ?? sendToOrca, model: send.model ?? sendToModel, terminal: send.terminal ?? sendToTerminal, app: send.app ?? sendToApp };
    // An installed app named like a bot that Orca does not have (macOS only), for the orca -> app fallback.
    this.findApp = send.findApp ?? ((name) => (process.platform === "darwin" ? looseAppName(name) : null));
    this.log = log;
    this.store = new PointStore(cfg.dir, now ? { now } : {});
    this.queue = Promise.resolve(); // shots are taken one at a time, so numbers follow the order said
  }

  get dir() { return this.store.dir; }

  // One shot at {x, y} (screen points on macOS, physical pixels on Windows), or where the pointer is.
  // said: the words that go with it; note: an extra line; source: voice | click | agent.
  // early: resolve with {batch, dir, mark: {n, x, y}, early: true} once the raw capture is on disk.
  capture(args = {}) {
    let grabbed;
    const early = args.early ? new Promise((ok) => { grabbed = ok; }) : null;
    const job = this.queue.then(() => this.take(args, grabbed));
    this.queue = job.catch(() => {});
    if (!early) return job;
    job.then((r) => grabbed?.(r), () => {});
    return Promise.race([early, job]);
  }

  async take({ x, y, said, note, source = "agent", app, window: win, batch, long = false, pages } = {}, grabbed) {
    if (!this.shoot) throw new Error(`point shots are not available on ${process.platform}`);
    if (long && !this.long) throw new Error(`long shots are not available on ${process.platform} yet`);
    mkdirSync(this.dir, { recursive: true });
    const b = this.store.batch(batch);
    // The same words at the same spot again (a take heard twice, a partial revised): the shot already kept.
    const prev = b.marks.at(-1), words0 = clip(said ?? note ?? "", 400);
    if (prev && !long && !prev.long && num(x) !== null && prev.x === Math.round(x) && prev.y === Math.round(y) && (prev.said ?? prev.note ?? "") === words0 &&
        this.store.now() - Date.parse(prev.at) < 60_000) return { batch: b.batch, dir: b.dir, notes: `${b.dir}/notes.md`, mark: prev, repeated: true };
    const n = b.marks.length + 1;
    const paths = this.store.paths(b, n);
    const words = clip(said ?? note ?? "", 120);
    const caption = this.cfg.caption && words ? `${n}. ${words}` : "";
    const t0 = Date.now();
    const onGrab = grabbed ? () => grabbed({ batch: b.batch, dir: b.dir, mark: { n, x: num(x) ?? null, y: num(y) ?? null }, early: true }) : undefined;
    const shoot = long ? this.long : this.shoot;
    const where = await shoot({ x: num(x), y: num(y), n, caption, onGrab, ...(num(pages) && { pages }) }, paths);
    const mark = {
      n, at: new Date().toISOString(), source, x: where.x, y: where.y,
      ...(said && { said: clip(said, 400) }), ...(note && { note: clip(note, 400) }),
      ...(app && { app: clip(app, 80) }), ...(win && { window: clip(win, 120) }),
      ...(caption && { caption }),
      ...(where.long && { long: where.long }),
      image: { width: where.width, height: where.height, px: where.px, py: where.py, scale: where.scale ?? 1 },
      ...(where.display && { display: where.display }),
      ...paths,
    };
    this.store.add(b, mark);
    this.log(`point: shot ${b.batch}#${n} at (${mark.x}, ${mark.y}) in ${Date.now() - t0} ms (${source})`);
    return { batch: b.batch, dir: b.dir, notes: `${b.dir}/notes.md`, mark };
  }

  // The words of the whole request, kept on the batch (the take may finish after its shots). A mark the
  // bar showed live kept its words growing until the next mark (the last one until the end): each such
  // shot is drawn again with those words, in the queue, so the file matches what the user saw.
  describe(batch, request) {
    const b = batch ? this.store.read(batch) : this.store.latest();
    if (!b) return null;
    b.request = clip(request, 600);
    this.store.write(b);
    if (this.remark && this.cfg.caption) this.queue = this.queue.then(() => this.recaption(b.batch)).catch((e) => this.log(`point: caption not redrawn: ${e.message}`));
    return b;
  }

  async recaption(name) {
    const b = this.store.read(name);
    if (!b) return;
    let changed = false;
    for (const [i, m] of b.marks.entries()) {
      if (m.source === "agent" || !m.caption) continue;
      const words = clip(i + 1 < b.marks.length ? b.marks[i + 1].said : b.request, 120);
      const caption = words ? `${m.n}. ${words}` : "";
      if (!caption || caption === m.caption) continue;
      await this.remark({ n: m.n, caption, x: m.x, y: m.y, px: m.image.px, py: m.image.py, scale: m.image.scale ?? 1, display: m.display }, m);
      m.caption = caption; changed = true;
    }
    if (changed) this.store.write(b);
  }

  list(limit = 10) { return this.store.list(limit); }

  get(batch) { return batch ? this.store.read(batch) : this.store.latest(); }

  // Sends a batch (default: the newest) to target orca (to = bot name), terminal (to = terminal title or
  // handle), model, or app (to = app name: pasted into its input box); records the result.
  async forward({ batch, target, to, chat, message, send = false } = {}) {
    await this.queue; // a shot or a caption still being drawn belongs to what is sent
    const b = this.get(batch);
    if (!b || !b.marks.length) throw new Error(batch ? `no point batch "${batch}"` : "no point shots yet");
    const f = this.cfg.forward;
    let kind = target ?? f.target;
    const rec = { at: new Date().toISOString(), target: kind };
    try {
      const r = await this.#sendAs(kind, b, { to, chat, message, send }).catch((e) => {
        // A spoken "send it to DeepSeek Harness" can reach the planner as an Orca bot: when Orca has no such bot
        // and an app of that name is installed, the batch is pasted into that app and sent there instead.
        const app = kind === "orca" && to && /no chat found for bot/.test(e.message) ? this.findApp(to) : null;
        if (!app) throw e;
        kind = rec.target = "app";
        this.log(`point: no Orca bot "${to}", pasting into the app ${app}`);
        return this.#sendAs("app", b, { to: app, message, send: true });
      });
      Object.assign(rec, { ok: true, to: r.to, ...(r.reply && { reply: String(r.reply).slice(0, 2000) }) });
      b.forwarded = [...(b.forwarded ?? []), rec];
      this.store.write(b);
      this.store.close(b.batch);
      this.log(`point: forwarded ${b.batch} to ${kind} ${r.to}`);
      return { batch: b.batch, dir: b.dir, ...r };
    } catch (e) {
      Object.assign(rec, { ok: false, to: to ?? f.bot ?? null, error: e.message });
      b.forwarded = [...(b.forwarded ?? []), rec];
      this.store.write(b);
      throw e;
    }
  }

  #sendAs(kind, b, { to, chat, message, send }) {
    const f = this.cfg.forward;
    return kind === "model" ? this.send.model(b, { brain: this.brain, vision: this.vision, message })
      : kind === "app" ? this.send.app(b, { app: to, message, keys: appKeysFor(f.apps, to), send: send === true })
      : kind === "terminal" ? this.send.terminal(b, { terminal: to ?? f.terminal, message, prefix: f.prefix, cli: orcaCli(f) })
      : this.send.orca(b, { bot: to ?? f.bot, chat: chat ?? f.chat, message, prefix: f.prefix, cli: orcaCli(f) });
  }
}
