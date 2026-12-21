// Mars Voice: the account server's live dictation (docs/account.md, "Mars Voice"), offered while the signed-in
// account's plan runs (`account.voice`). The apps stream to /voice/stream?model=mars as for a local model; the
// service relays the audio with the device token, which never leaves the service, and turns the server's answers
// into the local contract. Server side: 16 kHz mono 16-bit PCM in binary frames, then {"type":"stop"}; back come
// "ready", "text" ({final, interim}: final is all text settled so far) and "done" ({text}) or "error".
// Local side: {text, segment, is_final, is_eof} as for a local model, each newly settled part one final segment.
// The server bills every second it hears, so the relay (mars-relay.js) opens a dictation there only while the
// local voice activity gate (gate.js) hears speech: a silent room sends nothing. Audio goes to the account
// server; the plan's credits pay for it.
import { connectWebSocket } from "./ws.js";
import { MarsRelay } from "./mars-relay.js";

export const MARS_VOICE = "mars";
const FRAME_BYTES = 16384; // the server's largest binary frame

// What the apps show for a refused or failed dictation. Plain English words the apps look up
// (localizedLookup in Runtime.strings), never a server's raw message.
const WORDS = {
  signed_out: "Sign in to OpenSkydive to use Mars Voice",
  unauthorized: "Sign in to OpenSkydive again to use Mars Voice",
  plan_required: "Mars Voice needs an OpenSkydive plan",
  credits_exhausted: "This month's credits are used up",
  voice_unavailable: "Mars Voice is unavailable right now",
  unreachable: "Mars Voice could not be reached",
  transcription_failed: "Mars Voice could not hear that. Try again",
};
export const marsVoiceWords = (code) => WORDS[code] ?? WORDS.voice_unavailable;

// A refusal is remembered for a while, so the take voice mode starts after it fails at once with the same words
// (and the apps end voice mode and show them) instead of listening until the next speech is refused again.
const REMEMBER_MS = { unreachable: 30_000, default: 300_000 };
let refused = null; // { token, words, until }

/** Float32 samples in [-1, 1] as 16-bit little-endian PCM. */
export function pcm16(samples) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), i * 2);
  }
  return out;
}

/** Turns the server's cumulative text into newly settled parts. */
export class SegmentMapper {
  constructor(emit) { Object.assign(this, { emit, settled: "", segment: 0 }); }

  /** The part of `text` past what was already delivered, or "" when the server rewrote earlier words. */
  fresh(text) {
    if (!text.startsWith(this.settled)) { this.settled = text; return ""; }
    const part = text.slice(this.settled.length).trim();
    this.settled = text;
    return part;
  }

  message(m) {
    if (m.type === "text") {
      const part = this.fresh(String(m.final ?? ""));
      if (part) this.emit({ text: part, segment: this.segment++, is_final: true, is_eof: false });
      this.emit({ text: String(m.interim ?? "").trim(), segment: this.segment, is_final: false, is_eof: false });
    } else if (m.type === "done") {
      const part = this.fresh(String(m.text ?? ""));
      this.emit({ text: part, segment: this.segment++, is_final: true, is_eof: true });
    }
  }
}

// A dictation is always ended with "stop", never by closing its socket: measured against production on 2026-12-21,
// a dictation closed after 1.5 s of audio got no answer at all, while "stop" got "done" in 2.6 s and one left open
// without audio ended with transcription_failed after 34.5 s; the server keeps a closed dictation until then.
const SETTLE_MS = 8000;

/**
 * One dictation on the account server. Dials at once and queues audio until the socket is open. `onMessage` gets
 * the server's "text" and "done"; `onEnd({ code, status })` once: code null after "done", else why it ended.
 * Returns { send(Buffer), stop(), close() }.
 */
function dial(account, query, onMessage, onEnd, log) {
  const path = account.store.load().account?.voice?.path;
  const url = `${account.api.base.replace(/^http/, "ws")}${path}${query.size ? `?${query}` : ""}`;
  let ws = null, ended = false, stopped = false;
  const queue = [];
  const end = (code, refusal = false) => { if (!ended) { ended = true; onEnd({ code, refused: refusal }); } };
  // Ends the dictation on the server: "stop", then the socket closes on "done" or after SETTLE_MS.
  const settle = () => {
    const at = Date.now();
    ws.on("close", () => log(`voice: Mars Voice dictation settled ${((Date.now() - at) / 1000).toFixed(1)} s after the take ended`));
    if (!stopped) { stopped = true; ws.send(JSON.stringify({ type: "stop" })); }
    setTimeout(() => ws.close(), SETTLE_MS).unref?.();
  };
  connectWebSocket(url, { headers: { authorization: `Bearer ${account.token}` } }).then((socket) => {
    ws = socket;
    if (ended) {
      ws.on("message", (text) => { if (typeof text === "string" && /"type":"(done|error)"/.test(text)) ws.close(); });
      settle();
      return;
    }
    if (refused?.token === account.token) refused = null;
    ws.on("message", (text) => {
      if (typeof text !== "string") return;
      let m;
      try { m = JSON.parse(text); } catch { return; }
      if (m.type === "error") { end(m.error || "voice_unavailable"); ws.close(); return; }
      onMessage(m);
      if (m.type === "done") { end(null); ws.close(); }
    });
    ws.on("close", () => end("unreachable"));
    for (const b of queue.splice(0)) ws.sendBinary(b);
    if (stopped) ws.send(JSON.stringify({ type: "stop" }));
  }, (e) => {
    log(`voice: Mars Voice refused (${e.status ?? 0} ${e.code})`);
    if (e.status === 401) account.refresh?.().catch(() => {});
    const code = e.status === 401 ? "unauthorized" : e.code;
    refused = { token: account.token, words: marsVoiceWords(code), until: Date.now() + (REMEMBER_MS[code] ?? REMEMBER_MS.default) };
    end(code, true);
  });
  return {
    send(pcm) {
      for (let i = 0; i < pcm.length; i += FRAME_BYTES) {
        const b = pcm.subarray(i, i + FRAME_BYTES);
        ws ? ws.sendBinary(b) : queue.push(b);
      }
    },
    stop() { stopped = true; ws?.send(JSON.stringify({ type: "stop" })); },
    /** The socket to the account server is open (fallback.js tells a hung network from a slow first word). */
    get connected() { return !!ws; },
    /** The take is over: the dictation is stopped (not cut off) and nothing more is reported. */
    close() { end("closed"); if (ws) settle(); },
  };
}

/**
 * Opens a Mars Voice stream for `account` (an Account: token, api.base, the stored account's `voice`).
 * `params`: URLSearchParams with `locale` and `phrases`. Resolves with { feed(Float32Array), done(), close() },
 * like VoiceModels.open; rejects with an Error whose message is one of the words above. Dictations on the server
 * open and close inside it as speech comes and goes (MarsRelay).
 */
export async function openMarsVoice(account, params, onResult, log = () => {}) {
  if (!account?.token) throw new Error(marsVoiceWords("signed_out"));
  if (!account.store.load().account?.voice?.path) throw new Error(marsVoiceWords("plan_required"));
  if (refused && refused.token === account.token && refused.until > Date.now()) throw new Error(refused.words);
  const query = new URLSearchParams();
  for (const k of ["locale", "phrases"]) if (params.get(k)) query.set(k, params.get(k));
  return new MarsRelay((onMessage, onEnd) => dial(account, query, onMessage, onEnd, log), onResult, log, { words: marsVoiceWords, pcm16 });
}

/** Forgets a remembered refusal (tests, sign-in). */
export function forgetRefusal() { refused = null; }
