// The payments waiting for the user's word. guard.js asks before the step that would pay; only the OpenSkydive app
// can answer (routes.js), by a click or by words the user said after the question. One question at a time, one answer
// each: an id is spent by its first answer, so an answer can never be used again. No answer in 60 s, a stopped run, a
// client that went away, a closed command bar or an app that is not there all mean no.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { nounOf } from "./act-text.js";
import { spokenAnswer } from "./phrase.js";
import { consentTimeoutMs, DEFAULT_MS } from "./timeout.js";

export const TIMEOUT_MS = DEFAULT_MS;
const APP_WAIT_MS = 2500; // the app reconnects within this after a service restart
const REPEAT_MS = 30_000; // a payment just refused is not asked again for an outside client that retries at once
const AFTER_QUESTION_MS = 300; // speech counts from this long after the question stopped playing
const NO_START_MS = 1200; // the same for an engine that cannot say when speech began

// Who is acting: {run, client, signal, words, said}: words of the user, never of a page or a model, set where a request enters (Runtime.call, AgentRun.exec).
const scope = new AsyncLocalStorage();
export const withConsentScope = (who, fn) => scope.run(who, fn);
export const consentScope = () => scope.getStore() ?? {};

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
  constructor({ log = () => {}, now = () => Date.now(), timeoutMs = consentTimeoutMs(), appWaitMs = APP_WAIT_MS } = {}) {
    Object.assign(this, { log, now, timeoutMs, appWaitMs });
    this.apps = new Set(); // the app's open streams
    this.current = null;
    this.line = Promise.resolve();
    this.refused = new Map(); // fingerprint -> until
    this.waiters = new Set();
  }

  get pending() { return !!this.current; }

  /** Asks and waits: {allowed, reason}. info: {text, lang, action, amount, payee, app, mark}. */
  ask(info) {
    const who = consentScope();
    const next = this.line.then(() => this.open(info, who));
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
      this.current = { id, done, askedAt: null, run: who.run ?? null, text: info.text, until: this.now() + this.timeoutMs,
        event: { type: "consent", kind: info.kind ?? "payment", consent_id: id, run_id: who.run ?? null, client: who.run ? null : who.client ?? null, text: info.text, lang: info.lang, action: info.action, amount: info.amount ? { value: info.amount.value, currency: info.amount.currency } : null, payee: info.payee ?? null, app: info.app } };
      this.log(info.kind ? `consent: asked (${info.kind}, ${info.why})` : `consent: asked (${info.action}, amount ${info.amount ? "read" : "unclear"}, payee ${info.payee ? "read" : "unclear"}, ${info.why})`);
      this.cast(this.shown());
    });
    if (!res.allowed && res.reason === "declined") { this.refused.set(mark, this.now() + REPEAT_MS); if (this.refused.size > 50) this.refused.delete(this.refused.keys().next().value); }
    return res;
  }

  shown() { return { ...this.current.event, expires_in: Math.max(0, Math.round((this.current.until - this.now()) / 1000)) }; }

  /** The first answer to the open question; false for any other id. */
  settle(id, allowed, reason) {
    const c = this.current;
    if (!c || c.id !== id) return false;
    this.current = null;
    this.log(`consent: ${allowed ? "allowed" : "not allowed"} (${reason})`);
    this.cast({ type: "consent_closed", consent_id: id, run_id: c.run, allowed, reason });
    c.done({ allowed, reason });
    return true;
  }

  // The question has been played, or there is no voice: words said from now on may answer it.
  asked(id) { if (this.current?.id !== id) return false; this.current.askedAt ??= this.now(); return true; }

  /** Words the user said while the question is open: {answer: true | false | null}. startedAgo: ms since they began. */
  heard(id, text, startedAgo = null) {
    const c = this.current;
    if (!c || c.id !== id) return { answer: null, open: false };
    const late = c.askedAt != null && (Number.isFinite(startedAgo) ? this.now() - startedAgo >= c.askedAt + AFTER_QUESTION_MS : this.now() >= c.askedAt + NO_START_MS);
    const answer = late ? spokenAnswer(text, c.event.kind) : null;
    if (answer !== null) this.settle(id, answer, answer ? "agreed by voice" : "declined");
    else this.log(`consent: heard no answer (${late ? "not a plain yes or no" : "before the question ended"})`);
    return { answer, open: answer === null };
  }

  /** One stream of the app. It sees the open question at once; when the last one closes, the answer is no. */
  connect(send) {
    this.apps.add(send);
    for (const w of this.waiters) w();
    if (this.current) send(this.shown());
    return () => { if (this.apps.delete(send) && !this.apps.size && this.current) this.settle(this.current.id, false, "closed"); };
  }

  cast(ev) { for (const send of this.apps) { try { send(ev); } catch { /* a stream that just closed */ } } }

  waitForApp() {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); this.waiters.delete(done); resolve(); };
      const t = setTimeout(done, this.appWaitMs);
      this.waiters.add(done);
    });
  }
}
