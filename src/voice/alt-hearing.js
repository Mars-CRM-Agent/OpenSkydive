// A second hearing of a take. Mars Voice settles each utterance with a second recognition pass over it; until then,
// its words arrive as interim text from the first, streaming pass. The two passes are wrong in different places: the
// second is better at names, numbers and spelling ("Temu", "Open Calculator", "fish.html"), the first sometimes keeps
// a short word the second changed ("a reminder, call the dentist" against "a reminder called the dentist"). The
// relay (mars-relay.js) keeps the first-pass words of every settled utterance; the final segment carries them as
// `alt` when they differ. They are kept here for a moment under the final text, because the apps send only the text
// to POST /agent/intent: the intent rewrite (intent.js) then reads both, and the run of the take is told what the
// other pass heard (clarify.js altNote).
const TTL_MS = 120_000;
const kept = new Map(); // final text -> { alt, at }

const norm = (t) => String(t ?? "").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");

/** true when `a` and `b` say different words (punctuation, case and spaces ignored). */
export const differs = (a, b) => !!norm(a) && !!norm(b) && norm(a) !== norm(b);

/** Keeps `alt` as the other hearing of the final segment `text`. */
export function noteHearing(text, alt, now = Date.now()) {
  for (const [k, v] of kept) if (now - v.at > TTL_MS) kept.delete(k);
  const t = String(text ?? "").trim();
  if (t && differs(t, alt)) kept.set(t, { alt: String(alt).trim(), at: now });
}

/**
 * The other hearing of a take the apps send as `text`: the take itself, or a take that joins several final segments
 * (each one found in it is replaced by its other hearing). null when no part of it was heard twice.
 */
export function otherHearing(text, now = Date.now()) {
  let t = String(text ?? "").trim(), hit = false;
  if (!t) return null;
  for (const [final, v] of [...kept].sort((a, b) => b[0].length - a[0].length)) {
    if (now - v.at > TTL_MS || !t.includes(final)) continue;
    t = t.replace(final, v.alt);
    hit = true;
  }
  return hit && differs(t, text) ? t : null;
}

/** First-pass words of what settled between two relay messages: the last interim text, minus what is still interim. */
export function firstPass(lastInterim, interim) {
  const was = String(lastInterim ?? "").trim(), now = String(interim ?? "").trim();
  if (!was) return "";
  return now && was.endsWith(now) ? was.slice(0, -now.length).trim() : was;
}

export function forgetHearings() { kept.clear(); }
