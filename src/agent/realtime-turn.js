// Repairs to a Mars-Live session's turn, kept out of realtime.js (its size limit).
import { hanPieces } from "./han-spaces.js";
import { LiveTail } from "./live-tail.js";

/** The spoken words of a message with the spaces between Chinese pieces joined; a new turn starts afresh. */
export function joinSpoken(brain, v) {
  const words = v.serverContent?.outputTranscription;
  if (words?.text) words.text = (brain.spoken ??= hanPieces())(words.text);
  if (v.toolCall || v.serverContent?.turnComplete || v.serverContent?.interrupted) brain.spoken = null;
}

/**
 * brain.ask(args), and once more on a new session when a session's first answer is empty: asked again it spoke
 * without a word of text, and the run ended with "The model gave no answer." (macOS, 2026-12-27).
 */
export async function askFresh(brain, args) {
  const opened = !brain.ws, r = await brain.ask(args);
  if (!opened || r.text || r.toolCalls.length || brain.video || args.signal?.aborted || brain.closed) return r;
  if (brain.ws) brain.ws.onmessage = brain.ws.onclose = null;
  brain.ws?.close(); brain.ws = null;
  return brain.ask(args);
}

/** The brain's LiveTail (live-tail.js), made on its first message: it holds a spoken answer's last words. */
export function tailOf(brain) {
  return (brain.tail ??= new LiveTail((v) => brain.take(v), { log: (line) => brain.onTrace?.(line) }));
}

/**
 * A steer or Stop ends the generation in flight: the voice is told, as Live tells an interruption, so the next
 * answer speaks as a new generation instead of going on under one the user already talked over (voicegate.js).
 */
export function endGeneration(brain) {
  brain.tail?.release();
  brain.onVoice?.({ serverContent: { interrupted: true } });
}
