// What the user and the assistant have settled about apps, kept while the service runs: which app a spoken name means,
// which app it did not mean, the app last worked in, and the window changes a correction takes back (undo.js).
import { byId, idsOf, norm, sameApp } from "./resolve.js";

const RECENT_MS = 10 * 60_000;
const ASK_MS = 90_000;
const MAX = 60;

export class AppMemory {
  constructor({ now = Date.now } = {}) { Object.assign(this, { now, names: new Map(), not: new Map(), last: null, changes: [], turn: null, asking: null }); }

  /** `said` means `app` (it was opened or brought up under that name). */
  learn(said, app) {
    const k = norm(said);
    if (!k || !app) return;
    this.names.delete(k); this.names.set(k, app.id);
    if (this.names.size > MAX) this.names.delete(this.names.keys().next().value);
  }

  known(k, apps) { return this.names.has(k) ? byId(this.names.get(k), apps) : null; }

  /** The user said the app just picked for `said` is not the one: never pick it for those words again. */
  reject(said, app) {
    const k = norm(said);
    if (!k || !app) return;
    if (this.names.get(k)?.toLowerCase() === app.id.toLowerCase()) this.names.delete(k);
    const l = this.not.get(k) ?? new Set();
    for (const id of idsOf(app)) l.add(id);
    this.not.set(k, l);
  }

  wrong(k, apps) { const l = this.not.get(k); return l ? apps.filter((a) => idsOf(a).some((i) => l.has(i))) : []; }

  /** The last app the assistant picked for a request, and the words it was picked for. */
  picked(said, app) { this.turn = { said, app, at: this.now() }; this.asking = null; }
  get lastPick() { return this.turn && this.now() - this.turn.at < RECENT_MS ? this.turn : null; }

  /** The app the assistant last worked in, while it is recent. */
  worked(app) { if (app) this.last = { app, at: this.now(), front: null }; }
  get lastApp() { return this.last && this.now() - this.last.at < RECENT_MS ? this.last.app : null; }
  /** Which app was in front when that work ended. */
  left(front) { if (this.last) this.last.front = front ?? null; }
  /** Words that name no app mean the app last worked in, until the user moves to another one; then the app in front. */
  focus(front) {
    const l = this.lastApp;
    if (!l) return front ?? null;
    return !front || sameApp(l, front) || !this.last.front || sameApp(this.last.front, front) ? l : front;
  }

  /** One question is open: which of `apps` did "said" mean? The next words may answer it. */
  ask(said, apps, verb) { this.asking = { said, apps, verb, at: this.now() }; }
  get question() { return this.asking && this.now() - this.asking.at < ASK_MS ? this.asking : null; }

  changed(c) { this.changes.push({ ...c, at: this.now() }); this.changes.splice(0, this.changes.length - 6); }
  /** Changes of the newest run that made any, newest first; taken, so none is undone twice. */
  takeChanges() {
    const run = this.changes.at(-1)?.run;
    const l = this.changes.filter((c) => c.run === run && this.now() - c.at < RECENT_MS / 2).reverse();
    this.changes = [];
    return l;
  }
}
