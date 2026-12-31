// Small helpers shared by the realtime audio routes (audio.js, voice-direct.js), kept apart so those modules do not
// import each other (voice-duplex.js extends voice-direct.js, and audio.js picks between them).

// What a voice-direct run is started with: the task itself is only in the audio.
export const DIRECT_INSTRUCTION = "(The user gives you the task by voice right now. Listen, then act on it.)";
export const isSpoken = (instruction) => String(instruction ?? "").startsWith(DIRECT_INSTRUCTION);

/** The user's words of a run: its instruction, or for a voice-direct run what was heard ("" before that). */
export const taskWords = (run) => (isSpoken(run.instruction) ? (run.said ?? []).slice(1).join(" ") : run.instruction);

// Words a realtime planner heard as audio: they count as the user's words of the run (tool gates read them)
// and join its thread as voice, never re-sent as text.
export function heardByRun(run, text) {
  run.said?.push(text);
  run.thread?.push({ role: "user", content: text }, { kind: "voice", run: run.id });
}

/** Root mean square of PCM16 LE samples. */
export function rms(pcm) {
  const n = pcm.length >> 1;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) { const x = pcm.readInt16LE(i * 2); sum += x * x; }
  return Math.sqrt(sum / n);
}
