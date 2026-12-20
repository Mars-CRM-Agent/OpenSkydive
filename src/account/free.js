// Free credits without an account (founder 2026-12-21, docs/account.md "Free credits without signing in"): a
// signed-out install asks the server once for an osa_ install token worth 200 credits on the hosted default
// (Mars-2.0 Flare), so the first task works before any sign-in. The token lives in its own file next to
// account.json, so signing out does not ask for another one. When the credits are spent the server answers 402
// sign_in_required, the run ends with code "free_used", and the apps offer Sign in (which grants the 2,000-credit
// trial). Signed in, nothing here is used.
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { AccountStore } from "./store.js";

// The run's last words once the free credits are spent (code "free_used"); the apps show their own translation.
export const FREE_USED_TEXT = "You have used the free credits for trying OpenSkydive without an account. Sign in to get the free trial: 2,000 credits for 30 days.";

// After a refusal (429 too_many_installs, no network), ask again no sooner than this.
const RETRY_MS = 60 * 60_000;

export class FreeCredits {
  constructor(account, { file } = {}) {
    this.account = account;
    this.store = new AccountStore(file ?? join(dirname(account.cfg.account.file), "install.json"));
    this.asking = null;
  }

  load() { return this.store.load(); }
  get token() { return this.load().token ?? null; }

  // {used, limit} of the install, or null without one.
  credits() {
    const c = this.load().install?.credits;
    return c && Number.isFinite(c.limit) ? { used: Number(c.used) || 0, limit: Number(c.limit) } : null;
  }

  // The gateway while credits are left; null when spent or without a token.
  gateway() {
    const s = this.load();
    const c = this.credits();
    return s.token && c && c.used < c.limit && s.install?.gateway?.base_url ? s.install.gateway : null;
  }

  // Get an install token if this install has none (signed out only); safe to call often.
  ensure() {
    if (this.account.token || this.token) return Promise.resolve(this.status());
    const s = this.load();
    if (s.refused_at && this.account.now() - s.refused_at < RETRY_MS) return Promise.resolve(null);
    this.asking ??= this.account.api.call("POST", "/api/openskydive/install/token", { body: { device: hostname().slice(0, 60) } })
      .then((r) => {
        if (!r?.token) throw new Error("the server answered without a token");
        this.store.save({ token: r.token, install: r.install ?? null });
        this.account.applyProvider();
        this.account.log("account: free credits ready without signing in");
        return this.status();
      })
      .catch((e) => {
        this.store.update({ refused_at: this.account.now() });
        this.account.log(`account: no free credits: ${e.message}`);
        return null;
      })
      .finally(() => { this.asking = null; });
    return this.asking;
  }

  // Re-read the credits (signed out only). An unknown token is dropped, so the next ensure asks again.
  async refresh() {
    const token = this.token;
    if (this.account.token || !token) return this.ensure();
    try {
      const r = await this.account.api.call("GET", "/api/openskydive/install/me", { token });
      this.store.update({ install: r.install ?? null });
    } catch (e) {
      if (e.status === 401) this.store.clear(); else throw e;
    }
    this.account.applyProvider();
    return this.status();
  }

  // The server said the credits are spent (402 sign_in_required): stop using them until a refresh says otherwise.
  spent() {
    const s = this.load();
    const c = this.credits();
    if (!c) return;
    this.store.save({ ...s, install: { ...s.install, credits: { ...c, used: c.limit } } });
    this.account.applyProvider();
  }

  // For GET /account: {used, limit} while signed out with an install, else null.
  status() { return this.account.token ? null : this.credits(); }
}
