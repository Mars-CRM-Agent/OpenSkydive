// When a voice-direct session cannot open, the take is not lost: its audio is transcribed here and goes the usual
// way (intent check, then a run). Mainland China never falls back to a cloud recognizer outside it: only a voice
// model installed on this computer (FALLBACK_ORDER, src/voice/fallback.js) hears it there, and with none installed
// the user is told to type or install one. Elsewhere Mars Voice hears it, or an installed model when signed out.
import { pickFallback } from "../voice/fallback.js";
import { openMarsVoice } from "../voice/mars.js";
import { phrasesWithNames } from "../voice/names.js";

export const NO_LOCAL_MODEL = "The realtime voice session did not open, and this computer has no voice model to hear the take instead. Type the task, or install a voice model under Settings > Voice.";

/** PCM16 LE buffers as one Float32Array (what the recognizers take). */
export function toFloat(pcms) {
  const total = pcms.reduce((n, b) => n + (b.length >> 1), 0);
  const out = new Float32Array(total);
  let i = 0;
  for (const b of pcms) for (let k = 0; k + 1 < b.length; k += 2) out[i++] = b.readInt16LE(k) / 32768;
  return out;
}

/** The recognizer to use: { kind: "local", id } | { kind: "mars" } | null. */
export function fallbackRecognizer({ voice, mainland, account }) {
  const local = voice ? pickFallback(voice, "auto") : null;
  if (mainland) return local ? { kind: "local", id: local } : null;
  if (account?.token && account.store?.load?.().account?.voice?.path) return { kind: "mars" };
  return local ? { kind: "local", id: local } : null;
}

/**
 * A streaming recognizer for a take (voice-direct-gate.js, and the fallback below): {feed(Float32Array), done(),
 * close()}; onResult gets {text, is_final} partials, {is_eof} at the end, {type: "error"}. Rejects with NO_LOCAL_MODEL
 * when no recognizer may hear it.
 */
export async function openHearer({ voice, mainland, account, onResult, log = () => {} }) {
  const r = fallbackRecognizer({ voice, mainland, account });
  if (!r) throw new Error(NO_LOCAL_MODEL);
  log(`voice direct: ${r.kind === "local" ? r.id : "Mars Voice"} hears the take`);
  const params = new URLSearchParams({ phrases: phrasesWithNames(""), locale: mainland ? "zh-CN" : "" });
  return r.kind === "local" ? voice.open(r.id, onResult, { hotwords: params.get("phrases") }) : openMarsVoice(account, params, onResult, log);
}

/** The take's text ("" when nothing was heard); rejects with NO_LOCAL_MODEL when no recognizer may hear it. */
export async function transcribe({ voice, mainland, pcm, account, log = () => {}, timeoutMs = 15000 }) {
  const finals = [];
  let done;
  const over = new Promise((ok) => { done = ok; });
  const onResult = (x) => {
    if (x.type === "error") return done();
    if (x.is_final && x.text) finals.push(x.text);
    if (x.is_eof) done();
  };
  const stream = await openHearer({ voice, mainland, account, onResult, log });
  stream.feed(toFloat(pcm));
  stream.done();
  await Promise.race([over, new Promise((ok) => setTimeout(ok, timeoutMs))]);
  stream.close?.();
  return finals.join("").trim();
}
