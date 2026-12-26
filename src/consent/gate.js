// Consent gate for high-risk app authorization (and shared transport with future payment/action consent).
// Only real user clicks in OpenSkydive's UI can approve a high-risk app request (routes.js enforces
// the per-user consent key and rejects browser Origins and voice transcripts). One question at a time,
// one answer each: an id is spent on first settle. Timeout (60 s), stop, disconnect or missing app UI
// all default to deny.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export const TIMEOUT_MS = 60_000;
const APP_WAIT_MS = 2500;
const DECISIONS = new Set(["once", "always", "deny"]);

// Who is acting: { run, client, signal, said, once: Set<string> }.
const scope = new AsyncLocalStorage();
export const withConsentScope = (who, fn) => scope.run(who, fn);
export const consentScope = () => scope.getStore() ?? {};

export function langOf(said = []) {
  const text = (Array.isArray(said) ? said : [said]).filter(Boolean).join(" ");
  if (/\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "zh";
  return "en";
}

function promptCopy(appName, lang) {
  if (lang === "zh") {
    return {
      text: `允许 OpenSkydive 控制 ${appName} 吗？`,
      detail: `${appName} 属于高风险敏感应用。同意后，OpenSkydive 可在其中点击、输入和发送快捷键。你可以随时在“设置 › 权限”中撤销永久授权。`,
    };
  }
  return {
    text: `Allow OpenSkydive to control ${appName}?`,
    detail: `${appName} is a sensitive high-risk app. If you allow this, OpenSkydive can click, type and send shortcuts in it. You can revoke permanent access anytime in Settings › Permissions.`,
  };
}

export class ConsentGate {
  constructor({ log = () => {}, now = () => Date.now(), timeoutMs = TIMEOUT_MS, appWaitMs = APP_WAIT_MS, grant = () => {}, hasGrant = () => false } = {}) {
    Object.assign(this, { log, now, timeoutMs, appWaitMs, grant, hasGrant });
    this.apps = new Set(); // connected OpenSkydive UI SSE streams
    this.current = null;
    this.line = Promise.resolve();
    this.waiters = new Set();
  }

  get pending() { return !!this.current; }

  /** Ask the user to authorize controlling a consentable high-risk app. Returns { allowed, decision, reason }. */
  askHighRisk(hit, { said, canonicalId } = {}) {
    const who = consentScope();
    const appId = String(canonicalId || hit.id || "").trim().toLowerCase();
    const next = this.line.then(() => this.openHighRisk(hit, appId, said ?? who.said ?? [], who));
    this.line = next.catch(() => {});
    return next;
  }

  async openHighRisk(hit, appId, said, who) {
    const deny = (reason) => { this.log(`consent: high-risk ${appId} denied (${reason})`); return { allowed: false, decision: "deny", reason }; };
    if (who.signal?.aborted) return deny("stopped");
    if (this.hasGrant(appId)) return { allowed: true, decision: "always", reason: "permanently allowed" };
    if (who.once?.has(appId)) return { allowed: true, decision: "once", reason: "allowed in task" };
    if (!this.apps.size) await this.waitForApp();
    if (!this.apps.size) return deny("unavailable");
    if (who.signal?.aborted) return deny("stopped");

    const id = randomUUID();
    const lang = langOf(said);
    const copy = promptCopy(hit.name, lang);
    const res = await new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, "deny", "timeout", { source: "system" }), this.timeoutMs);
      const onAbort = () => this.settle(id, "deny", "stopped", { source: "system" });
      who.signal?.addEventListener("abort", onAbort, { once: true });
      const done = (r) => { clearTimeout(timer); who.signal?.removeEventListener("abort", onAbort); resolve(r); };
      this.current = {
        id, kind: "high_risk_app", done, run: who.run ?? null, who, appId, appName: hit.name, riskKind: hit.kind,
        until: this.now() + this.timeoutMs,
        event: {
          type: "consent", kind: "high_risk_app", consent_id: id, run_id: who.run ?? null,
          client: who.run ? null : who.client ?? null,
          app_id: appId, app_name: hit.name, risk_kind: hit.kind,
          text: copy.text, detail: copy.detail, lang,
          choices: ["once", "always", "deny"],
        },
      };
      this.log(`consent: asked high-risk ${appId} (${hit.name})`);
      this.cast(this.shown());
    });
    return res;
  }

  shown() {
    return { ...this.current.event, expires_in: Math.max(0, Math.round((this.current.until - this.now()) / 1000)) };
  }

  /** Settle the open question. High-risk approvals ("once" / "always") require source === "click". */
  settle(id, decision, reason = null, { source = "unknown" } = {}) {
    const c = this.current;
    if (!c || c.id !== id || !DECISIONS.has(decision)) return false;
    const allowed = decision === "once" || decision === "always";
    if (c.kind === "high_risk_app" && allowed && source !== "click") {
      this.log(`consent: rejected non-click approval for ${c.appId} (source=${source})`);
      return false;
    }
    this.current = null;
    if (decision === "once") {
      c.who?.once?.add(c.appId);
    } else if (decision === "always") {
      c.who?.once?.add(c.appId);
      this.grant({ id: c.appId, name: c.appName, kind: c.riskKind });
    }
    const why = reason || (decision === "always" ? "allowed permanently by click" : decision === "once" ? "allowed once by click" : "declined");
    this.log(`consent: ${c.appId} ${decision} (${why})`);
    this.cast({ type: "consent_closed", consent_id: id, run_id: c.run, allowed, decision, reason: why });
    c.done({ allowed, decision, reason: why });
    return true;
  }

  connect(send) {
    this.apps.add(send);
    for (const wake of [...this.waiters]) wake();
    if (this.current) try { send(this.shown()); } catch {}
    return () => {
      this.apps.delete(send);
      if (!this.apps.size && this.current) this.settle(this.current.id, "deny", "closed", { source: "system" });
    };
  }

  cast(ev) {
    for (const send of [...this.apps]) {
      try { send(ev); } catch { this.apps.delete(send); }
    }
  }

  waitForApp() {
    if (this.apps.size) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); this.waiters.delete(done); resolve(); };
      const t = setTimeout(done, this.appWaitMs);
      this.waiters.add(done);
    });
  }
}
