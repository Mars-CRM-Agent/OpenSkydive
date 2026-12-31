// A Gemini Live session for raw voice (BidiGenerateContent over the service's own WebSocket client, ws.js, so it
// runs on Node 20 too): setup with tools, a system instruction, input transcription and a sliding context
// window, then microphone audio in (realtimeInput.audio, PCM16 at 16 kHz) and server messages out. Live models
// answer in AUDIO only (TEXT is refused at setup); the listener (src/agent/listener.js) acts on tool calls and
// drops the audio. Used by the voice listener; the realtime planner keeps its own session (src/agent/realtime.js).
import { connectWebSocket } from "./ws.js";
import { resolveApiKey } from "../config.js";
import { AUDIO_MIME, SILENCE_MS } from "../agent/realtime.js";

export const LIVE_URL = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
export const LIVE_MODEL = "gemini-3.1-flash-live-preview";
export const NO_LIVE_KEY = "Realtime audio needs a Gemini Live key: add it under Settings > Model > Live video.";

// The Live provider for voice: the planner's when it is one, else any "realtime": "gemini-live" provider, else
// the default model on GEMINI_API_KEY (or a key the app saved for "gemini-live"). Returns { provider, apiKey }.
// hosted (voice-direct's full-duplex listener, src/agent/audio.js): the account's Mars-Live, which bills each
// generation against the plan, instead of a Gemini key of the user's own.
export function liveProvider(providers = [], preferred, { hosted = false } = {}) {
  const live = providers.filter((p) => p.realtime === (hosted ? "mars-live" : "gemini-live"));
  const p = live.find((x) => x.name === preferred) ?? live[0] ?? { name: "gemini-live", model: LIVE_MODEL, apiKeyEnv: "GEMINI_API_KEY" };
  let apiKey;
  try { apiKey = resolveApiKey(p); } catch { apiKey = undefined; }
  return { provider: p, apiKey };
}

/**
 * Opens a session and resolves once Live answers setupComplete. `onMessage(v)` gets every later server message,
 * `onClose(reason)` the end of the session (not called after close()). `connect` (tests) dials in place of ws.js.
 */
export async function openLive({ provider, apiKey, system, tools = [], onMessage = () => {}, onClose = () => {}, connect = connectWebSocket, timeoutMs = 10000 }) {
  const model = provider.model?.startsWith("models/") ? provider.model : `models/${provider.model || LIVE_MODEL}`;
  // Mars-Live is the account's relay: the token rides in a header and the relay picks the upstream model.
  const ws = provider.realtime === "mars-live"
    ? await connect(provider.baseUrl, { timeoutMs, headers: { authorization: `Bearer ${apiKey ?? ""}` } })
    : await connect(`${provider.baseUrl || LIVE_URL}?key=${encodeURIComponent(apiKey ?? "")}`, { timeoutMs });
  let closed = false, ready = false;
  const setup = {
    model,
    generationConfig: { responseModalities: ["AUDIO"] },
    inputAudioTranscription: {},
    realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: SILENCE_MS } },
    contextWindowCompression: { slidingWindow: {} },
    ...(system && { systemInstruction: { parts: [{ text: system }] } }),
    ...(tools.length && { tools: [{ functionDeclarations: tools }] }),
  };
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => { fail(new Error("Gemini Live: no answer to setup")); ws.close(); }, timeoutMs);
    ws.on("message", (m) => {
      let v;
      try { v = JSON.parse(typeof m === "string" ? m : m.toString("utf8")); } catch { return; }
      if (!ready) {
        if (v.setupComplete) { ready = true; clearTimeout(timer); ok(); }
        return;
      }
      onMessage(v);
    });
    ws.on("close", () => {
      clearTimeout(timer);
      if (!ready) return fail(new Error("Gemini Live: closed during setup (is the key valid?)"));
      if (!closed) { closed = true; onClose("closed by the server"); }
    });
    ws.send(JSON.stringify({ setup }));
  });
  const send = (v) => { if (!closed) ws.send(JSON.stringify(v)); };
  return {
    send,
    // PCM16 LE samples (a Buffer) as one realtime audio chunk.
    audio: (pcm) => send({ realtimeInput: { audio: { data: Buffer.from(pcm).toString("base64"), mimeType: AUDIO_MIME } } }),
    // The microphone paused (the app's take ended): Live ends the spoken turn without waiting for silence.
    audioEnd: () => send({ realtimeInput: { audioStreamEnd: true } }),
    // Context the model reads without answering (run states), as a user turn that is not complete.
    note: (text) => send({ clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: false } }),
    toolResponse: (functionResponses) => send({ toolResponse: { functionResponses } }),
    close: () => { if (closed) return; closed = true; ws.close(); },
    get closed() { return closed; },
  };
}

// Live spaces Chinese out character by character ("打 开 备 忘 录 ,"): no space next to a Han character.
export function tidy(text) {
  return text.replace(/(?<=\p{Script=Han})\s+(?=[\p{Script=Han}\p{P}])|(?<=\p{P})\s+(?=\p{Script=Han})/gu, "").trim();
}
