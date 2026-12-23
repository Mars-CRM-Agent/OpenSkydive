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

/** The context line that tells the planner to ask first. */
export function askNote(ask) {
  return ask ? `Ask first: this spoken request may mean two different things. Call no tool yet: ask the user exactly this one question, in their language, and wait for the answer: ${ask}` : "";
}

export function forgetAsks() { asked.clear(); }
