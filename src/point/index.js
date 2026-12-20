// Point shots: "this", "here", "这个" said while pointing becomes a picture (docs/point-shots.md).
// A shot is the display under the pointer with a numbered red ring where the pointer was, the words
// said with it as a caption, and a close-up crop; shots of one request gather in a batch folder with
// a Markdown note, and a batch can be forwarded to an Orca bot or to the vision model.
// Taking a shot never moves the pointer, never brings an app forward and never touches the keyboard.
import { mkdirSync } from "node:fs";
import { PointStore } from "./store.js";
import { orcaCli, sendToModel, sendToOrca } from "./forward.js";
import { shootDarwin } from "./shoot-darwin.js";
import { shootWin32 } from "./shoot-win32.js";

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const platformShoot = (os = process.platform) => (os === "win32" ? shootWin32 : os === "darwin" ? shootDarwin : null);

export class Points {
  // cfg: pointConfig() (config.js); vision: a Vision for model forwarding; shoot/send: test seams.
  constructor(cfg, { vision = null, shoot = platformShoot(), now, send = {}, log = () => {} } = {}) {
    this.cfg = cfg;
    this.vision = vision;
    this.brain = null; // () => the planner's ChatBrain or null, set by the service (http.js) for model forwarding
    this.shoot = shoot;
    this.send = { orca: send.orca ?? sendToOrca, model: send.model ?? sendToModel };
    this.log = log;
    this.store = new PointStore(cfg.dir, now ? { now } : {});
    this.queue = Promise.resolve(); // shots are taken one at a time, so numbers follow the order said
  }

  get dir() { return this.store.dir; }

  // One shot at {x, y} (screen points on macOS, physical pixels on Windows), or where the pointer is.
  // said: the words that go with it; note: an extra line; source: voice | click | agent.
  capture(args = {}) {
    const job = this.queue.then(() => this.take(args));
    this.queue = job.catch(() => {});
    return job;
  }

  async take({ x, y, said, note, source = "agent", app, window: win, batch } = {}) {
    if (!this.shoot) throw new Error(`point shots are not available on ${process.platform}`);
    mkdirSync(this.dir, { recursive: true });
    const b = this.store.batch(batch);
    // The same words at the same spot again (a take heard twice, a partial revised): the shot already kept.
    const prev = b.marks.at(-1), words0 = clip(said ?? note ?? "", 400);
    if (prev && num(x) !== null && prev.x === Math.round(x) && prev.y === Math.round(y) && (prev.said ?? prev.note ?? "") === words0 &&
        this.store.now() - Date.parse(prev.at) < 60_000) return { batch: b.batch, dir: b.dir, notes: `${b.dir}/notes.md`, mark: prev, repeated: true };
    const n = b.marks.length + 1;
    const paths = this.store.paths(b, n);
    const words = clip(said ?? note ?? "", 120);
    const caption = this.cfg.caption && words ? `${n}. ${words}` : "";
    const t0 = Date.now();
    const where = await this.shoot({ x: num(x), y: num(y), n, caption }, paths);
    const mark = {
      n, at: new Date().toISOString(), source, x: where.x, y: where.y,
      ...(said && { said: clip(said, 400) }), ...(note && { note: clip(note, 400) }),
      ...(app && { app: clip(app, 80) }), ...(win && { window: clip(win, 120) }),
      image: { width: where.width, height: where.height, px: where.px, py: where.py },
      ...paths,
    };
    this.store.add(b, mark);
    this.log(`point: shot ${b.batch}#${n} at (${mark.x}, ${mark.y}) in ${Date.now() - t0} ms (${source})`);
    return { batch: b.batch, dir: b.dir, notes: `${b.dir}/notes.md`, mark };
  }

  // The words of the whole request, kept on the batch (the take may finish after its shots).
  describe(batch, request) {
    const b = batch ? this.store.read(batch) : this.store.latest();
    if (!b) return null;
    b.request = clip(request, 600);
    this.store.write(b);
    return b;
  }

  list(limit = 10) { return this.store.list(limit); }

  get(batch) { return batch ? this.store.read(batch) : this.store.latest(); }

  // Sends a batch (default: the newest) to target orca (to = bot name) or model; records the result.
  async forward({ batch, target, to, chat, message } = {}) {
    const b = this.get(batch);
    if (!b || !b.marks.length) throw new Error(batch ? `no point batch "${batch}"` : "no point shots yet");
    const f = this.cfg.forward;
    const kind = target ?? f.target;
    const rec = { at: new Date().toISOString(), target: kind };
    try {
      const r = kind === "model"
        ? await this.send.model(b, { brain: this.brain, vision: this.vision, message })
        : await this.send.orca(b, { bot: to ?? f.bot, chat: chat ?? f.chat, message, prefix: f.prefix, cli: orcaCli(f) });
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
}
