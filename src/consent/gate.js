// Consent gate shared by payment/action prompts (docs/payment-consent.md) and high-risk app prompts.
// Only the OpenSkydive app can answer (routes.js); high-risk app prompts accept real clicks only (never voice).
// One question at a time, one answer each: an id is spent on first settle. Timeout (60 s), stop, disconnect or
// missing app UI all default to deny.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { nounOf } from "./act-text.js";
import { SPEECH, appSounds } from "../voice/speech-log.js";
import { judgeYes } from "./alone.js";
import { spokenAnswer } from "./phrase.js";
import { consentTimeoutMs, DEFAULT_MS } from "./timeout.js";

export const TIMEOUT_MS = DEFAULT_MS;
const APP_WAIT_MS = 2500; // the app reconnects within this after a service restart
const REPEAT_MS = 30_000; // a payment just refused is not asked again for an outside client that retries at once
const AFTER_QUESTION_MS = 300; // speech counts from this long after the question stopped playing
const NO_START_MS = 1200; // the same for an engine that cannot say when speech began
const HR_DECISIONS = new Set(["once", "always", "deny"]);
const RECHECK_MS = 100, RECHECKS = 80; // a yes waits this often and long for speech still being transcribed
const EARLIER_MS = 10_000; // takes that were no answer are read together with a yes that comes this soon after them

// Who is acting: {run, client, signal, words, said, once}: words of the user, never of a page or a model.
const scope = new AsyncLocalStorage();
export const withConsentScope = (who, fn) => scope.run(who, fn);
export const consentScope = () => scope.getStore() ?? {};

export function langOf(said = []) {
  const text = (Array.isArray(said) ? said : [said]).filter(Boolean).join(" ");
  if (/\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "zh";
  return "en";
}

function highRiskCopy(appName, lang) {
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

/** Thrown instead of the step. Its message is what a model reads; `payment` ends a run (verify.js paymentStop). */
export class PaymentDeclined extends Error {
  constructor(reason, lang = "en", kind = "payment") {
    const noun = nounOf(kind), verb = { payment: "pay", deletion: "delete it", post: "post it", message: "send it" }[noun], done = { payment: "paid", deletion: "deleted", post: "posted", message: "sent" }[noun];
    super(`${noun} not approved (${reason}): the user did not agree to this ${noun}, so nothing was ${kind === "payment" ? "sent" : "done"}. Do not repeat it and do not look for another way to ${verb}. Tell the user nothing was ${done}, and stop.`);
    this.code = "payment_declined";
    this.payment = { reason, lang, kind };
  }
}

export class ConsentGate {
  constructor({ log = () => {}, now = () => Date.now(), timeoutMs = consentTimeoutMs(), appWaitMs = APP_WAIT_MS, speech = SPEECH, grant = () => {}, hasGrant = () => false } = {}) {
    Object.assign(this, { log, now, timeoutMs, appWaitMs, speech, grant, hasGrant });
    this.apps = new Set(); // the app's open streams
    this.current = null;
    this.line = Promise.resolve();
    this.refused = new Map(); // fingerprint -> until
    this.waiters = new Set();
  }

  get pending() { return !!this.current; }

  /** Asks and waits for payment/action consent: {allowed, reason}. */
  ask(info) {
    const who = consentScope();
    const next = this.line.then(() => this.open(info, who));
    this.line = next.catch(() => {});
    return next;
  }

  /** Asks and waits for consentable high-risk app control: {allowed, decision, reason}. */
  askHighRisk(hit, { said, canonicalId } = {}) {
    const who = consentScope();
    const appId = String(canonicalId || hit.id || "").trim().toLowerCase();
    const next = this.line.then(() => this.openHighRisk(hit, appId, said ?? who.said ?? [], who));
    this.line = next.catch(() => {});
    return next;
  }

  async open(info, who) {
    const no = (reason) => { this.log(`consent: not allowed (${reason})`); return { allowed: false, reason }; };
    if (who.signal?.aborted) return no("stopped");
    const mark = `${who.run ?? who.client ?? ""}|${info.mark}`;
    if (this.refused.get(mark) > this.now()) return no("declined");
    if (!this.apps.size) await this.waitForApp();
    if (!this.apps.size) return no("unavailable");
    if (who.signal?.aborted) return no("stopped");
    const id = randomUUID();
    const res = await new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, false, "timeout"), this.timeoutMs);
      const onAbort = () => this.settle(id, false, "stopped");
      who.signal?.addEventListener("abort", onAbort, { once: true });
      const done = (r) => { clearTimeout(timer); who.signal?.removeEventListener("abort", onAbort); resolve(r); };
      this.current = { id, kind: info.kind ?? "payment", done, askedAt: null, playedFrom: null, takes: [], run: who.run ?? null, text: info.text, until: this.now() + this.timeoutMs,
        event: { type: "consent", kind: info.kind ?? "payment", consent_id: id, run_id: who.run ?? null, client: who.run ? null : who.client ?? null, text: info.text, lang: info.lang, action: info.action, amount: info.amount ? { value: info.amount.value, currency: info.amount.currency } : null, payee: info.payee ?? null, app: info.app } };
      this.log(info.kind ? `consent: asked (${info.kind}, ${info.why})` : `consent: asked (${info.action}, amount ${info.amount ? "read" : "unclear"}, payee ${info.payee ? "read" : "unclear"}, ${info.why})`);
      this.cast(this.shown());
    });
    if (!res.allowed && res.reason === "declined") { this.refused.set(mark, this.now() + REPEAT_MS); if (this.refused.size > 50) this.refused.delete(this.refused.keys().next().value); }
    return res;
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
    const copy = highRiskCopy(hit.name, lang);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, "deny", "timeout", { source: "system" }), this.timeoutMs);
      const onAbort = () => this.settle(id, "deny", "stopped", { source: "system" });
      who.signal?.addEventListener("abort", onAbort, { once: true });
      const done = (r) => { clearTimeout(timer); who.signal?.removeEventListener("abort", onAbort); resolve(r); };
      this.current = {
        id, kind: "high_risk_app", done, run: who.run ?? null, who, appId, appName: hit.name, riskKind: hit.kind,
        until: this.now() + this.timeoutMs,
        event: {
          type: "consent", kind: "high_risk_app", consent_id: id, run_id: who.run ?? null,
          client: who.run ? null : who.client ?? null, app_id: appId, app_name: hit.name, risk_kind: hit.kind,
          text: copy.text, detail: copy.detail, lang, choices: ["once", "always", "deny"],
        },
      };
      this.log(`consent: asked high-risk ${appId} (${hit.name})`);
      this.cast(this.shown());
    });
  }

  shown() { return { ...this.current.event, expires_in: Math.max(0, Math.round((this.current.until - this.now()) / 1000)) }; }

  /** Settle the open question. High-risk approvals ("once"/"always") require source === "click". */
  settle(id, answer, reason = null, { source = "unknown" } = {}) {
    const c = this.current;
    if (!c || c.id !== id) return false;
    if (c.kind === "high_risk_app") {
      const decision = typeof answer === "string" ? answer : (answer === false ? "deny" : null);
      if (!decision || !HR_DECISIONS.has(decision)) return false;
      const allowed = decision === "once" || decision === "always";
      if (allowed && source !== "click") {
        this.log(`consent: rejected non-click approval for ${c.appId} (source=${source})`);
        return false;
      }
      this.current = null;
      if (decision === "once") c.who?.once?.add(c.appId);
      else if (decision === "always") { c.who?.once?.add(c.appId); this.grant({ id: c.appId, name: c.appName, kind: c.riskKind }); }
      const why = reason || (decision === "always" ? "allowed permanently by click" : decision === "once" ? "allowed once by click" : "declined");
      this.log(`consent: ${c.appId} ${decision} (${why})`);
      this.cast({ type: "consent_closed", consent_id: id, run_id: c.run, allowed, decision, reason: why });
      c.done({ allowed, decision, reason: why });
      return true;
    }
    const allowed = !!answer;
    this.current = null;
    this.log(`consent: ${allowed ? "allowed" : "not allowed"} (${reason})`);
    this.cast({ type: "consent_closed", consent_id: id, run_id: c.run, allowed, reason });
    c.done({ allowed, reason });
    return true;
  }

  // The question has been played, or there is no voice: words said from now on may answer it.
  asked(id) { if (this.current?.id !== id || this.current.kind === "high_risk_app") return false; this.current.askedAt ??= this.now(); return true; }

  /** The app is about to play the question aloud: the microphone may hear it. */
  played(id) { if (this.current?.id === id && this.current.kind !== "high_risk_app") this.current.playedFrom ??= this.now(); }

  /**
   * Words the user said while a payment/action question is open (never approves high-risk apps).
   * A no always counts; a yes counts after the question and on its own (alone.js).
   */
  heard(id, text, startedAgo = null, { wordsAgo = null, sounds = null } = {}) {
    const c = this.current, now = this.now();
    if (!c || c.id !== id) return { answer: null, open: false };
    if (c.kind === "high_risk_app") return { answer: null, open: true, forbidden: true };
    const kind = c.event.kind, plain = spokenAnswer(text, kind);
    const earlier = c.takes.filter((t) => now - t.at < EARLIER_MS).map((t) => t.text);
    c.takes.push({ text, at: now });
    if (plain === false) return this.answered(c, false, "declined");
    if (plain === null) return this.unanswered(c, "not a plain yes or no");
    if (c.askedAt == null || (Number.isFinite(startedAgo) ? now - startedAgo < c.askedAt + AFTER_QUESTION_MS : now < c.askedAt + NO_START_MS)) return this.unanswered(c, "before the question ended");
    const own = Array.isArray(sounds) ? appSounds(sounds, now) : null, wordsAt = Number.isFinite(wordsAgo) ? now - wordsAgo : null;
    const judge = (left) => {
      if (this.current !== c) return { answer: null, open: false };
      const r = judgeYes({ text, kind, log: this.speech.fresh ? this.speech : null, sounds: own, earlier, wordsAt, question: { text: c.text, playedFrom: c.playedFrom, askedAt: c.askedAt } });
      if (r.verdict === "alone") return this.answered(c, true, "agreed by voice");
      if (r.verdict === "no") return this.answered(c, false, "declined");
      if (r.verdict === "pending" && left > 0) { setTimeout(() => judge(left - 1), RECHECK_MS).unref?.(); return { answer: null, open: true }; }
      return this.unanswered(c, `a yes that does not count: ${r.why}`);
    };
    return judge(RECHECKS);
  }

  answered(c, answer, reason) { this.settle(c.id, answer, reason); return { answer, open: false }; }
  unanswered(c, why) { this.log(`consent: heard no answer (${why})`); return { answer: null, open: this.current === c }; }

  /** One stream of the app. It sees the open question at once; when the last one closes, the answer is no. */
  connect(send) {
    this.apps.add(send);
    for (const w of this.waiters) w();
    if (this.current) try { send(this.shown()); } catch {}
    return () => {
      if (this.apps.delete(send) && !this.apps.size && this.current) {
        const c = this.current;
        this.settle(c.id, c.kind === "high_risk_app" ? "deny" : false, "closed", { source: "system" });
      }
    };
  }

  cast(ev) { for (const send of [...this.apps]) { try { send(ev); } catch { this.apps.delete(send); } } }

  waitForApp() {
    if (this.apps.size) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); this.waiters.delete(done); resolve(); };
      const t = setTimeout(done, this.appWaitMs);
      this.waiters.add(done);
    });
  }
}
