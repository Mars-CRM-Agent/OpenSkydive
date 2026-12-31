// Doubao Seed-Realtime in voice-direct mode (voice-direct.js): the user's own microphone is the trigger, so no cue
// is spoken, the run's text is context, and the take's audio streams into the session.
import { BUILTIN_NAMES } from "../voice/names.js";

export const LISTEN_NOTE = "The user talks to you directly by voice; the text above is context. Act on what they say: " +
  "call the next tool, or, when the task is done, give the final answer in one or two sentences in the language they speak, " +
  "stating the result itself. If what they said could mean two different things, ask one short question first. " +
  `Speech recognition often mishears product names; when a heard word sounds like one of these, the user most likely means it: ${BUILTIN_NAMES.join(", ")}.`;

/** Microphone audio (base64 PCM16, 16 kHz mono) into brain's session, in the API's packets; false without one. */
export function sendDirect(brain, data, packet) {
  const ws = brain.ws;
  if (!ws || ws.readyState !== 1) return false;
  if (brain.muted) { ws.send(JSON.stringify({ type: "input_audio_unmute.commit" })); brain.muted = false; }
  const pcm = Buffer.from(data, "base64");
  for (let i = 0; i < pcm.length; i += packet) ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: pcm.subarray(i, i + packet).toString("base64") }));
  return true;
}

/** The take ended: close the utterance now and mute (the upstream needs a mute rather than silence that stops). */
export function endDirect(brain) {
  const ws = brain.ws;
  if (!ws || ws.readyState !== 1 || brain.muted) return;
  ws.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
  ws.send(JSON.stringify({ type: "input_audio_mute.commit" }));
  brain.muted = true;
}
