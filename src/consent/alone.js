// Is a spoken yes to a payment question a yes on its own? "我不 … 同意" with a pause in it reaches the service as two
// pieces, and the first can come late, come back as "我" or not at all. So a yes is judged by when things were said
// (voice/speech-log.js), not by when their text came: with other speech less than LONE_MS before it, whatever that
// speech was (not understood, failed, no words), it is no yes and the question stays open. The user says it again on
// its own, or clicks. Speech still being transcribed is waited for (gate.js).
import { clauses } from "../agent/exitcmd.js";
import { isEcho } from "../agent/voicecmd.js";
import { gapMs } from "../voice/speech-log.js";
import { spokenAnswer } from "./phrase.js";

export const LONE_MS = 3000;
const ECHO_TAIL_MS = 500; // the question can still be heard this long after the app stopped playing it
const WORDS_SLACK_MS = 250;
const WORD_MS = 160; // voiced sound that opens a dictation (voice/gate.js)

/**
 * {verdict: "alone" | "pending" | "no" | "blocked", why}. `text`: the yes; `kind`: what is asked; `log`: the service's
 * record when it heard this microphone, else null; `sounds`: the app's own stretches (appSounds), else null; `earlier`:
 * takes that were no answer just before; `wordsAt`: when the first words of this take were shown; `question`:
 * {text, playedFrom, askedAt}. `fits`: what counts as the answer (default: a plain yes); `since`: speech that ended before
 * this is not read (the amount step reads only what was said after it opened).
 */
export function judgeYes({ text, kind, log, sounds, earlier = [], wordsAt = null, question, fits = null, since = -Infinity }) {
  const yes = fits ?? ((t) => spokenAnswer(t, kind) === true);
  const refused = (parts) => parts.some((_, i) => i < parts.length - 1 && spokenAnswer(parts.slice(i).join("，"), kind) === false);
  const bursts = (log?.bursts ?? []).filter((b) => b.to > since);
  if (bursts.some((b) => b.text === null)) return { verdict: "pending", why: "speech is still being transcribed" };
  const all = (log ? log.sounds() : sounds ?? []).filter((s) => s.to > since);
  if (!all.length) return { verdict: "blocked", why: "no record of the sound" };
  const burstOf = (s) => bursts.find((b) => s.from < b.to && s.to > b.from);

  // The dictation the yes came from, when its audio went to the account server. Without one (a local model, an engine of
  // the app, Mars Voice replaced after a failure), the yes is the last sound.
  const last = bursts.findLast((b) => yes(b.text));
  const mine = last && !all.some((s) => s.from >= last.to && s.voiced >= WORD_MS && !burstOf(s)) ? last : null;
  if (!mine && burstOf(all.at(-1))) return { verdict: "blocked", why: "the last speech was not the yes" };
  const after = mine ? bursts.slice(bursts.indexOf(mine) + 1) : [];
  if (after.some((b) => spokenAnswer(b.text, kind) === false)) return { verdict: "no", why: "refused right after" };
  if (after.length) return { verdict: "blocked", why: "more was said after it" };

  const upTo = mine ? all.filter((s) => s.from < mine.to) : all;
  if (mine && !upTo.some((s) => s.to > mine.from)) return { verdict: "blocked", why: "no record of the sound" };
  const count = Math.max(1, clauses(mine ? mine.text : text).length); // "同意。同意。" is two sounds
  let first = Math.max(0, upTo.length - count);
  if (!mine && wordsAt != null && upTo[first].from > wordsAt + WORDS_SLACK_MS) return { verdict: "blocked", why: "more was said after it" };
  // By the record of the sound, not by when its words came: a yes that began before the question finished is no answer.
  if (question.askedAt != null && upTo[first].from < question.askedAt) return { verdict: "blocked", why: "said before the question ended" };

  // The question itself, heard back through the speaker, only when its words show it: they must carry the question's
  // own content (an amount, a payee), not only an answer. Sound with no words is other speech.
  const own = (s) => {
    if (question.playedFrom == null || s.from < question.playedFrom || s.from >= question.askedAt) return false;
    const heard = burstOf(s)?.text;
    if (!heard) return false;
    return s.to <= question.askedAt + ECHO_TAIL_MS && spokenAnswer(heard, kind) === null && isEcho(heard, [question.text]);
  };
  const chain = new Set(mine ? [mine] : []); // the dictations said without a pause of LONE_MS, latest first
  let blocked = false;
  for (let i = first - 1; i >= 0; i--) {
    if (own(upTo[i])) continue;
    if (gapMs(upTo[i], upTo[first]) >= LONE_MS) break;
    const b = burstOf(upTo[i]);
    if (!b || b === mine || !yes(b.text)) blocked = true;
    if (b) chain.add(b);
    first = i;
  }
  if (!blocked) return { verdict: "alone", why: "on its own" };
  if (refused([...chain].reverse().map((b) => b.text).filter(Boolean)) || refused([...earlier, text])) return { verdict: "no", why: "a refusal with a pause in it" };
  return { verdict: "blocked", why: `other speech less than ${LONE_MS / 1000} s before it` };
}
