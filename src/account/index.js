// The optional MarsDataAI account (docs/account.md): sign-in through the website with a loopback
// PKCE callback, the device token, and the hosted model it unlocks. Signed out, every call here is a
// no-op and the service works exactly as before.
import { randomBytes, createHash } from "node:crypto";
import { hostname } from "node:os";
import { AccountStore } from "./store.js";
import { AccountApi, AccountApiError } from "./api.js";
import { countSyncedSkills } from "./skills.js";
import { OrderWatch } from "./orders.js";
import { Notices } from "./notices.js";
import { FreeCredits } from "./free.js";
import { SignInLog } from "./signin.js";
import { SignInLinks, LINK_LIFE_MS } from "./links.js";
import { playbookDir } from "../agent/playbooks.js";

export const CLOUD_PROVIDER = "openskydive-cloud";
// Mars-Live, the hosted live-video planner of a running plan (account.live): a streaming provider under this name.
export const LIVE_PROVIDER = `${CLOUD_PROVIDER}-live`;
const VISION_TOKENS = 2048;
const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export class Account {
  // cfg: the service config (cfg.account.{api,file}, cfg.providers); deps (tests): {fetch, now, orders, reach}.
  constructor({ cfg, port = 18790, log = () => {}, deps = {} }) {
    this.cfg = cfg;
    this.port = port;
    this.log = log;
    this.now = deps.now ?? Date.now;
    this.playbookDir = deps.playbookDir ?? playbookDir();
    this.store = new AccountStore(cfg.account.file);
    this.api = new AccountApi(cfg.account.api, deps.fetch);
    this.links = new SignInLinks({ accountFile: cfg.account.file, now: () => this.now(), log: (l) => this.log(l) }); // open sign-in links (links.js)
    this.orders = new OrderWatch(this, deps.orders); // a checkout's order, watched until paid
    this.notices = new Notices(this); // one-time messages from OpenSkydive, shown once by the app
    this.free = new FreeCredits(this, { file: deps.freeFile }); // 200 credits before any sign-in (free.js)
    this.signin = new SignInLog(this, deps.signin); // why a sign-in did not finish (signin.js)
    this.reach = deps.reach ?? {}; // the token exchange's retry waits (api.js callReaching)
    this.applyProvider();
  }

  get token() { return this.store.load().token ?? null; }
  redirectUri() { return `http://127.0.0.1:${this.port}/account/callback`; }

  status() {
    const s = this.store.load();
    const a = s.account ?? {};
    return {
      signed_in: !!s.token, user_id: s.token ? a.user_id ?? null : null, email: a.email ?? null, plan: a.plan ?? null, plan_ends_at: a.plan_ends_at ?? null,
      credits: a.credits ?? null, hosted_model: a.gateway ? CLOUD_PROVIDER : null, voice: !!(s.token && a.voice?.path), live: s.token && a.live?.path ? a.live.model ?? null : null, use_hosted: s.use_hosted !== false,
      memory_sync: !!s.memory_sync, skills_synced: s.token ? countSyncedSkills(this.playbookDir) : 0, server: this.cfg.account.api,
      free_credits: this.free.status(), ...this.orders.view(), notices: this.notices.list(),
      ...(this.usage?.status() ?? { usage_log: false, usage_queued: 0 }),
    };
  }

  // The planner provider while a plan is active, or signed out while free credits are left (free.js), and the
  // user keeps "Use hosted model" on; null otherwise, so the Model settings decide as before.
  // `preferred`: the provider the user picked; a hosted one they picked wins over the default.
  hostedProvider(preferred) {
    const s = this.store.load();
    if (s.use_hosted === false || (!s.token && !this.free.gateway())) return null;
    // Mars-Live is a streaming planner: only Settings > Model > Live video picks it (settings.js livePlanner).
    const names = (this.cfg.providers ?? []).filter((p) => isCloud(p.name) && !p.realtime).map((p) => p.name);
    return names.includes(preferred) ? preferred : names.includes(CLOUD_PROVIDER) ? CLOUD_PROVIDER : null;
  }

  // The hosted default model as a vision provider config, for grounding when the local vision model
  // is not there (vision/index.js fallback); null signed out, without a plan, or with hosted off.
  hostedVision() {
    if (!this.hostedProvider()) return null;
    return (this.cfg.providers ?? []).find((p) => p.name === CLOUD_PROVIDER) ?? null;
  }

  // Why no hosted model serves a signed-in account: "no_plan" (no trial or plan running), "off" (the user
  // turned "Use the hosted model" off), or null (it does, or signed out).
  hostedGap() {
    const s = this.store.load();
    if (!s.token) return null;
    if (!s.account?.gateway?.base_url) return "no_plan";
    return s.use_hosted === false ? "off" : null;
  }

  setUseHosted(enabled) {
    this.store.update({ use_hosted: !!enabled });
    if (enabled) this.onHostedOn?.(); // a model pinned in the command bar would still plan over it
    return this.status();
  }

  // Step 1-2 of the sign-in: a URL for the default browser.
  login({ returnTo } = {}) {
    for (const p of this.links.prune()) this.signin.expired(p);
    this.signin.opening(this.links);
    const state = b64url(randomBytes(24));
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash("sha256").update(verifier).digest());
    const target = returnTo === "onboarding" ? "onboarding" : "settings";
    this.links.add(state, { verifier, challenge, redirect: this.redirectUri(), at: this.now(), returnTo: target });
    this.signin.watch(this.links, state); // a link that never comes back is reported (signin.js)
    const q = new URLSearchParams({
      state, code_challenge: challenge, code_challenge_method: "S256", redirect_uri: this.redirectUri(), device: hostname().slice(0, 60),
      expires_in: String(LINK_LIFE_MS / 1000), // the page refuses to approve a link past this; without it, past 10 minutes
    });
    return { url: `${this.cfg.account.api}/openskydive/connect?${q}`, state };
  }

  returnTarget(state) { return (state && this.links.get(state)?.returnTo) || "settings"; }

  // Step 4: the browser came back with ?code&state (or ?error). A failure is logged with its stage (signin.js).
  async callback(params) {
    try { return await this.exchange(params); } catch (e) { this.signin.failed(e); throw e; }
  }

  async exchange(params) {
    const state = params.get("state");
    const p = state && this.links.get(state);
    if (!p || this.links.expired(p)) {
      throw Object.assign(new AccountApiError(400, "bad_state", "This sign-in link expired. Start again from OpenSkydive."), { known: !!p });
    }
    this.links.take(state);
    // The challenge names this link to the server in the callback page's failure report (signin.js reportBeacon).
    try { return await this.finish(p, params); } catch (e) { e.challenge ??= p.challenge; throw e; }
  }

  async finish(p, params) {
    if (params.get("error")) {
      throw Object.assign(new AccountApiError(400, params.get("error"), params.get("error_description") ?? "Sign-in was cancelled."), { stage: "website" });
    }
    const code = params.get("code");
    if (!code) throw new AccountApiError(400, "no_code", "The website sent no sign-in code.");
    const onRetry = (e, n) => this.log(`account: code exchange try ${n} did not reach the server (${e.message}); trying again`);
    const r = await this.api.callReaching("POST", "/api/openskydive/device/token", { body: { code, code_verifier: p.verifier, redirect_uri: p.redirect } }, { ...this.reach, onRetry });
    if (!r.token) throw new AccountApiError(502, "no_token", "The server answered without a token.");
    // A fresh sign-in plans on the hosted model again, whatever was picked while signed out.
    this.store.save({ ...this.store.load(), token: r.token, account: r.account ?? null, memory_sent: [], use_hosted: undefined });
    this.applyProvider();
    this.onHostedOn?.();
    this.usage?.signedIn?.(); // install-path events held while signed out, then the sign-in (docs/usage-log.md)
    this.log(`account: signed in as ${r.account?.email ?? "?"} (plan ${r.account?.plan ?? "none"})`);
    return this.status();
  }

  // Re-read the account (plan, credits, gateway). A refused token signs out.
  async refresh() {
    const token = this.token;
    if (!token) { await this.free.refresh().catch((e) => this.log(`account: free credits not read: ${e.message}`)); return this.status(); }
    try {
      const r = await this.api.call("GET", "/api/openskydive/me", { token });
      this.store.update({ account: r.account ?? null });
      await this.notices.pull().catch((e) => this.log(`account: notices not read: ${e.message}`));
    } catch (e) {
      if (e.status === 401) { this.forget("token refused"); } else throw e;
    }
    this.applyProvider();
    return this.status();
  }

  async logout() {
    const token = this.token;
    if (token) await this.api.call("DELETE", "/api/openskydive/device/token", { token }).catch((e) => this.log(`account: revoke failed: ${e.message}`));
    this.forget("signed out");
    return this.status();
  }

  forget(why) {
    this.orders.stop();
    this.usage?.clear(); // signed out: no usage record is kept
    this.store.clear();
    this.crashes?.sync(); // signed out: pending crash reports are deleted, none are captured
    this.applyProvider();
    this.log(`account: ${why}`);
  }

  // The hosted models of an active plan as providers (in memory only; the token never reaches the
  // config file): the default as "openskydive-cloud", the others as "openskydive-cloud-<word>".
  // Removed again when the plan or the sign-in ends.
  applyProvider(cfg = this.cfg) {
    if (!Array.isArray(cfg.providers)) return;
    const s = this.store.load();
    // Signed out: the free credits' gateway (the default model only) with the install token.
    const g = s.token ? s.account?.gateway : s.use_hosted === false ? null : this.free.gateway();
    const key = s.token ?? this.free.token;
    cfg.providers = cfg.providers.filter((p) => !isCloud(p.name));
    const live = s.token ? s.account?.live : null;
    if (live?.path) cfg.providers.push({ name: LIVE_PROVIDER, realtime: "mars-live", model: live.model ?? "Mars-Live", baseUrl: liveUrl(this.cfg.account.api, live.path), apiKey: s.token });
    if (!g?.base_url) return;
    for (const [i, m] of cloudModels(g).entries()) {
      const levels = { ...(m.reasoning_style && { reasoningStyle: m.reasoning_style }), ...(m.default_reasoning && { reasoningDefault: m.default_reasoning }) };
      const context = m.context_tokens ?? g.context_tokens;
      cfg.providers.push({
        name: cloudName(m.id, i), baseUrl: g.base_url, model: m.id, convention: m.convention ?? g.convention ?? "norm1000",
        // The gateway thinks at low by default even for grounding, so 256 tokens could end before the answer.
        stream: true, apiKey: key, ...levels, maxTokens: VISION_TOKENS, ...(context && { contextTokens: context }),
      });
    }
  }
}

// The live socket's URL: the account API's origin with ws(s).
export const liveUrl = (api, path) => { const u = new URL(path, api); u.protocol = u.protocol === "http:" ? "ws:" : "wss:"; return u.href; };

// gateway.models, default first; a server that sends only gateway.model has one model.
export function cloudModels(g) {
  const list = Array.isArray(g?.models) ? g.models.filter((m) => m?.id) : [];
  return list.length ? list : g?.model ? [{ id: g.model, convention: g.convention }] : [];
}
export const cloudName = (id, i) => i === 0 ? CLOUD_PROVIDER : `${CLOUD_PROVIDER}-${String(id).trim().split(/\s+/).pop().toLowerCase().replace(/[^a-z0-9.-]/g, "")}`;
export const isCloud = (name) => name === CLOUD_PROVIDER || String(name ?? "").startsWith(`${CLOUD_PROVIDER}-`);
