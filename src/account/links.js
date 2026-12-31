// The sign-in links this machine opened and still accepts (docs/account.md "Sign-in"): state -> {verifier, challenge,
// redirect, at, returnTo}. A new user often needs longer than a few minutes on the website (sign-up, a code by SMS or
// e-mail, a captcha), and the service can restart meanwhile (an update, a permission grant, a crash). A link kept only
// in memory for ten minutes then met bad_state although the user had approved it, so links live a day and are kept in
// `sign-in.json` next to account.json, with the same protection (store.js). A state and its verifier are worth nothing
// without the one-time code the website issues for that link, and each link works once.
import { dirname, join } from "node:path";
import { AccountStore } from "./store.js";

export const LINK_LIFE_MS = 24 * 60 * 60_000;
// The oldest links go first beyond this, so a client that keeps asking for links cannot grow the file.
const MAX_LINKS = 20;
const KEPT = ["verifier", "challenge", "redirect", "at", "returnTo", "reported"];

const usable = (p) => !!p && typeof p.verifier === "string" && typeof p.redirect === "string" && Number.isFinite(p.at);

export class SignInLinks {
  // accountFile: the account file, whose folder holds sign-in.json; store (tests): an AccountStore.
  constructor({ accountFile, now = Date.now, log = () => {}, store }) {
    this.now = now;
    this.log = log;
    this.store = store ?? new AccountStore(join(dirname(accountFile), "sign-in.json"));
    this.links = new Map();
    this.read();
  }

  // Take over the links another run of the service (or another service on this account file) saved. A link this
  // process already holds keeps its own object: watch() and opening() mark it.
  read() {
    for (const [state, p] of Object.entries(this.store.load().links ?? {})) {
      if (usable(p) && !this.expired(p) && !this.links.has(state)) this.links.set(state, p);
    }
  }

  // Sign-in must work on a full or read-only disk too: the link then lives in memory only.
  save() {
    const links = {};
    for (const [state, p] of this.links) links[state] = Object.fromEntries(KEPT.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
    try { this.store.save({ links }); } catch (e) { this.log(`account: sign-in links not saved: ${e.message}`); }
  }

  expired(p) { return this.now() - p.at > LINK_LIFE_MS; }

  // Drop the links past their life; answers them, for the log.
  prune() {
    const gone = [...this.links].filter(([, p]) => this.expired(p));
    for (const [state] of gone) this.links.delete(state);
    return gone.map(([, p]) => p);
  }

  add(state, p) {
    this.read();
    this.links.set(state, p);
    const extra = [...this.links].sort(([, a], [, b]) => a.at - b.at).slice(0, Math.max(0, this.links.size - MAX_LINKS));
    for (const [old] of extra) this.links.delete(old);
    this.save();
  }

  // The link of a state, or undefined. Reads the file again for one this process did not open.
  get(state) {
    if (!this.links.has(state)) this.read();
    return this.links.get(state);
  }

  // Use a link up: it answers one callback, also after a restart.
  take(state) {
    const p = this.get(state);
    if (!p) return undefined;
    this.links.delete(state);
    this.save();
    return p;
  }

  values() { return this.links.values(); }
  entries() { return this.links.entries(); }
  get size() { return this.links.size; }
}
