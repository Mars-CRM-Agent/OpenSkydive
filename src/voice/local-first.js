// On-device first: a take on Mars Voice that asks for it (/voice/stream?model=mars&fallback=auto&prefer=local)
// runs on the installed on-device model fallback.js picks, and goes to Mars Voice only when that model cannot
// open. Measured on 2026-12-22 with 100 real mixed Chinese-English utterances (ASCEND, docs/voice-fallback.md),
// the on-device models were more accurate than Mars Voice (character error rate 9.8-12.6 % against 18.9 %) and
// answered sooner after the key was released (91-652 ms against 942 ms), at no credit cost. The app gets one
// {notice, model, reason: "local-first"} frame naming the model before any text, so it can say where it listens.
export const LOCAL_FIRST = "Listening on this computer";

/**
 * Opens the take on on-device model `fallbackId` with `hotwords` (names.js localPhrases); when it cannot open, on `openCloud(onResult)` instead.
 * Resolves with { feed, done, close } like VoiceModels.open.
 */
export async function openLocalFirst({ voice, fallbackId, hotwords = "", onResult, openCloud, log = () => {} }) {
  let local;
  try {
    local = await voice.open(fallbackId, onResult, { hotwords });
  } catch (e) {
    log(`voice: on-device ${fallbackId} did not open (${e.message}); using Mars Voice`);
    return openCloud(onResult);
  }
  log(`voice: on-device first: ${fallbackId}`);
  onResult({ type: "notice", message: LOCAL_FIRST, model: fallbackId, reason: "local-first" });
  return local;
}
