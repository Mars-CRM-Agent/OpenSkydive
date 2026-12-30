// Ask first: a voice take whose words, as heard, plausibly mean two different things (a name that may be a
// misheard word: "打开 term" could be the Temu app or a terminal) is not acted on until the user answers one
// short question. The intent rewrite (intent.js) returns the question as "ask"; it is kept here for a minute
// under the take's text, and the run that the take becomes is told, through its context line (thread.js
// withContext), to ask it and call no tool first. Its answer to the user is the question; the user's reply
// continues the thread as usual. Nothing new is shown by the apps: the question is the run's answer text.
const TTL_MS = 60_000;
const asked = new Map(); // normalized text -> { ask, at }

const norm = (t) => String(t ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

/** Keeps the verdict's question under the take as heard and as rewritten. */
export function noteAsk(heard, verdict, now = Date.now()) {
  const ask = typeof verdict?.ask === "string" ? verdict.ask.trim().slice(0, 200) : "";
  if (!ask || verdict.instruction === false) return;
  for (const [k, v] of asked) if (now - v.at > TTL_MS) asked.delete(k);
  for (const t of [heard, verdict.text]) if (norm(t)) asked.set(norm(t), { ask, at: now });
}

/** The question to ask before acting on `text`, once (it is taken), or null. */
export function takeAsk(text, now = Date.now()) {
  const k = norm(text);
  const hit = k && asked.get(k);
  if (!hit) return null;
  asked.delete(k);
  return now - hit.at <= TTL_MS ? hit.ask : null;
}

/** The lead of the ask-first line; a run whose instruction carries it gets no tool until it has asked (loop.js). */
export const ASK_LEAD = "Ask first: ";

// An empty first reply used to be nudged with "Call the next tool", and the second turn had its tools again: the run
// then acted on a guess instead of asking. The nudge of an ask-first run asks for the question instead.
export const ASK_NUDGE = "You replied with nothing. Ask the user the question from the ask-first note now, in their language, and call no tool.";

/** The context line that tells the planner to ask first. */
export function askNote(ask) {
  return ask ? `${ASK_LEAD}this spoken request may mean two different things. Call no tool yet: ask the user one short question, in their language, and wait for the answer. The question: ${ask}` : "";
}

export function forgetAsks() { asked.clear(); alts.clear(); }

// The other hearing of a take (alt-hearing.js) that the rewrite did not follow: its run sees it, once, beside the words.
const alts = new Map(); // normalized instruction -> { alt, at }

/** Keeps `alt` for the run of `text` when the two say different words. */
export function noteAlt(text, alt, now = Date.now()) {
  if (typeof alt !== "string" || !norm(alt) || !norm(text) || norm(alt) === norm(text)) return;
  for (const [k, v] of alts) if (now - v.at > TTL_MS) alts.delete(k);
  alts.set(norm(text), { alt: alt.trim().slice(0, 300), at: now });
}

/** The other hearing to show the run of `text`, once, or null. */
export function takeAlt(text, now = Date.now()) {
  const k = norm(text), hit = k && alts.get(k);
  if (!hit) return null;
  alts.delete(k);
  return now - hit.at <= TTL_MS ? hit.alt : null;
}

/** The context line with the other hearing. */
export function altNote(alt) {
  return alt ? `[Speech recognition also heard this request as: "${alt}". It was unsure only where the two differ; where they do, follow the reading that makes sense as what the user wants done.]` : "";
}

// When to ask (founder's rule 2026-12-23: "拿不准时宁可问一句，但普通指令不能多问"). The rewrite replaced a heard Latin
// word with a vocabulary name, and the heard word is itself a real, different thing the user could mean: an app, a
// command or a common word (term -> Temu, turn -> Temu, Tim -> Temu; TIM is also an app). A word that is only a
// misspelling of the name (shoppie -> Shopee, h -> Edge) is corrected without asking, and a take the rewrite left
// alone, or a Chinese take, never asks.
const REAL = new Set(["term", "terminal", "cmd", "shell", "powershell", "bash", "console", "turn", "team", "teams", "time",
  "tim", "qq", "wps", "word", "excel", "edge", "mail", "note", "notes", "code", "photos", "music", "maps", "safari", "chrome", "finder",
  "notepad", "paint", "calculator", "calendar", "settings", "store", "teams", "zoom", "line", "telegram", "wechat"]);

/** The question to ask when the rewrite swapped a real word for a vocabulary name, else null. */
export function swapAsk(heard, rewritten, vocabulary = []) {
  if (typeof rewritten !== "string") return null;
  const low = rewritten.toLowerCase(), was = String(heard ?? "").toLowerCase();
  const gone = (was.match(/[a-z][a-z0-9+.-]*/g) ?? []).filter((w) => !new RegExp(`(^|[^a-z])${w.replace(/[.+]/g, "\\$&")}([^a-z]|$)`).test(low));
  const real = gone.find((w) => REAL.has(w));
  const name = vocabulary.find((v) => typeof v === "string" && v.trim() && low.includes(v.toLowerCase()) && !was.includes(v.toLowerCase()));
  if (!real || !name) return null;
  // Skip asking only when the heard words with spaces removed already contain the app name
  // (or the compound token of the app name that holds `real`, e.g. "quick time" -> "quicktime" in "QuickTime Player").
  // Misheard words like "team" -> "Microsoft Teams", "code" -> "Xcode", "note" -> "Notes" do NOT match and still ask.
  const compactHeard = was.replace(/[^a-z0-9]+/g, "");
  const compactName = name.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const holdingToken = (name.toLowerCase().match(/[a-z0-9]+/g) ?? []).find((tok) => tok.includes(real));
  if (compactHeard.includes(compactName) || (holdingToken && holdingToken.length > real.length && compactHeard.includes(holdingToken))) return null;
  return `whether they mean ${name} or "${real}" (the word as heard)`;
}
