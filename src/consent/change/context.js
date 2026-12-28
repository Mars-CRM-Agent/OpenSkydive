// The user message for the change judge: what OpenSkydive has when a payment question opens (the user's own words for
// the run, consent/index.js asRun; the app, page title and page lines the step was read from, guard.js assess; the
// question asked). Page lines that may carry a card number, a code, a password, an ID or a phone number are left out
// (lines.js); what is left is cut to 400 characters. This format was accepted on 2026-12-28 with prompt.js.
import { safeLines } from "./lines.js";

export function changeContext({ said = [], app, title, lines = [], question }, utterance) {
  const out = [];
  if (said.length) out.push(`Task in progress (the user's words): ${said.join(" / ").slice(0, 300)}`);
  out.push(`Paying in: ${app ?? "?"}${title ? ` (page: ${title})` : ""}`);
  const page = safeLines(Array.isArray(lines) ? lines.join("\n") : lines).join(" | ").slice(0, 400);
  if (page) out.push(`Page text: ${page}`);
  out.push(`The agent's last message to the user: ${question}`);
  out.push(`The user's latest utterance: ${String(utterance).trim().slice(0, 600)}`);
  return out.join("\n");
}
