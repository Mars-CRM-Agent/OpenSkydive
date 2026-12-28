// Consent gate shared by payment/action prompts (docs/payment-consent.md) and high-risk app prompts.
export { ConsentGate, PaymentDeclined, TIMEOUT_MS, withConsentScope, consentScope, langOf } from "./gate.js";
export { consentInputs, checkNamed } from "./guard.js";
export { consentRoute } from "./routes.js";
export { consentKey, keyFile, keyMatches, KEY_HEADER } from "./key.js";
import { withConsentScope } from "./gate.js";
import { kindOf, nounOf } from "./act-text.js";
import { declinedText, langOf as phraseLang } from "./phrase.js";

/** Runs a planner's step as its run: a question names the run, and stopping the run answers it with no. */
export const asRun = (run, signal, fn) => withConsentScope({
  run: run.id, signal,
  words: (run.said ?? []).at(-1) ?? run.instruction,
  said: run.said?.length ? [...run.said] : [run.instruction].filter(Boolean),
  once: run.onceAllowed,
  edits: (run.consentEdits ??= { n: 0 }), // payments asked again after a change (gate.js EDITS)
}, fn);

/** The end of a run whose payment was not made, in the user's language, or null. */
export const paymentStop = (results) => { const p = results.find((r) => r.failed?.payment && r.failed.payment.reason !== "edited")?.failed.payment; return p ? declinedText(p.reason, p.lang, p.kind) : null; };

/** Why the run ended, for the usage log: "deletion not approved" for a declined deletion, never "payment" for all. */
export const declinedNote = (results) => { const p = results.find((r) => r.failed?.payment)?.failed.payment; return p ? `${nounOf(p.kind)} not approved` : null; };
export const declinedNoteIn = (note) => /\b(payment|deletion|post|message) not approved\b/.exec(note)?.[0] ?? null;

/** The same for a delegated run, whose agent only sees text: read from the tool result it was given. */
export const paymentIn = (note, words) => { const m = /\b(payment|deletion|post|message) not approved \((\w+)\)/.exec(note); return m ? declinedText(m[2], phraseLang(words), kindOf(m[1])) : null; };
