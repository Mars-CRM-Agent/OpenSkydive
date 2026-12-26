// Payment consent: the user agrees to each payment before the step that makes it (docs/payment-consent.md).
export { ConsentGate, PaymentDeclined, withConsentScope, consentScope } from "./gate.js";
export { consentInputs, checkNamed } from "./guard.js";
export { consentRoute } from "./routes.js";
export { consentKey } from "./key.js";
import { withConsentScope } from "./gate.js";
import { declinedText, langOf } from "./phrase.js";

/** Runs a planner's step as its run: a question names the run, and stopping the run answers it with no. */
export const asRun = (run, signal, fn) => withConsentScope({ run: run.id, signal, words: (run.said ?? []).at(-1) ?? run.instruction }, fn);

/** The end of a run whose payment was not made, in the user's language, or null. */
export const paymentStop = (results) => { const p = results.find((r) => r.failed?.payment)?.failed.payment; return p ? declinedText(p.reason, p.lang) : null; };

/** The same for a delegated run, whose agent only sees text: read from the tool result it was given. */
export const paymentIn = (note, words) => { const m = /payment not approved \((\w+)\)/.exec(note); return m ? declinedText(m[1], langOf(words)) : null; };
