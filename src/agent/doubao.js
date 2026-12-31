// Doubao realtime brain: Volcengine Seed-Realtime 1.0 (豆包实时音视频通话) over a WebSocket, behind the same
// turn() interface as ChatBrain and the Gemini Live RealtimeBrain, with live video of the app a run works on
// (video.js streams its window as input_image_buffer.append frames). Enable with `agent.realtime: true` and
//   { "name": "doubao-live", "realtime": "doubao", "model": "1.3.0.0", "apiKeyEnv": "DOUBAO_SPEECH_API_KEY" }
// The key is a 豆包语音 console API Key (X-Api-Key) whose project has 实时音视频通话 opened; an account
// without it is refused at the handshake (45000030 "requested resource not granted").
// How the protocol was fitted to a planner (all measured on 1.3.0.0, 2026-12-20):
// - Replies start on speech only. A user text item (conversation.item.create) is stored but answers nothing,
//   and response.create is refused as an unknown event. The run therefore travels as text in the session
//   instructions (rebuilt with session.update when the user adds a message), and a short phrase spoken by the
//   recorded clip (doubao-cue.js, never the system voice) starts the reply: with the task in the instructions, a frame of a code word
//   and "请继续" the model read the frame, did the sum and called the tool with it.
// - Tool calls arrive as response.function_call_arguments.done; results go back as conversation.item.create
//   (role tool, content input_text) and the model continues by itself, after all of them (a 4 s late
//   result was waited for). response.output_text.done ends an answer; response.done follows seconds later,
//   after the voice, and carries only billed durations (vision and audio milliseconds).
// - Frames must be the session's frame_format (JPEG here: the helper's stream) and at most 2 per second;
//   the gateway drops faster ones without an error, so sendFrame refuses them instead.
// - The model's voice (TTS audio, PCM16 24 kHz) is the user's spoken feedback: every message also goes to onVoice
//   (voiceout.js); its text is what the run uses. The microphone stays muted between cues.
import { resolveApiKey } from "../config.js";
import { cuePcm } from "./doubao-cue.js";
import { asksAboutSelf } from "./identity.js";
import { VIDEO_NOTE } from "./realtime.js";
import { VOICE_NOTE, spokenBase } from "./voiceout.js";
import { BUILTIN_NAMES } from "../voice/names.js";
import { paceNote, realtimeSpeaker } from "./voiceconf.js";

const URL_BASE = "wss://openspeech.bytedance.com/api/v3/realtime";
export const DOUBAO_MODEL = "1.3.0.0";
const VOICE = "zh_female_vv_jupiter_bigtts";
const PACKET = 640; // 20 ms of 16 kHz mono s16le, the size and pace the API asks for
const HISTORY_CHARS = 60000; // instructions, history and tool results share a 64K-token context
const RESULT_CHARS = 4000;
const FRAME_GAP_MS = 500;

export const CUE_NOTE = "The user's messages and the run so far are written above as text. A short spoken phrase " +
  "such as \"请继续\" or \"Please continue\" is only the signal to act on the newest user message (\"Act on this now\"): never reply to " +
  "that phrase itself and never ask what to do. Call the next tool, or, when the task is done, give the final " +
  "answer: state the result itself (what you did, the value or text the app shows) in one or two sentences, in the " +
  "language of the user's message, and never end with a question to the user.";

// For a question about OpenSkydive itself (identity.js asksAboutSelf). Told in words not to use a tool, the model still
// looked at the screen or opened an app first in 7 of 21 answers (2026-12-25), so that session gets no tools
// (session()), and this note has no "next tool" in it. The spoken phrase is Chinese and pulled English questions along.
export const SELF_NOTE = "The newest user message (\"Act on this now\") is a question about you. A short spoken phrase such as " +
  "\"请继续\" is only the signal to answer it: never reply to that phrase. Answer from \"Who you are\" above, in one sentence, in the language " +
  "of the question, whatever language that phrase is in";
const selfAsk = (messages) => { const m = messages.at(-1), q = m?.role === "user" ? textOf(m.content).split("\n").at(-1) : ""; return asksAboutSelf(q) ? q : ""; };
const selfNote = (q) => `${SELF_NOTE}: ${/\p{Script=Han}/u.test(q) ? "answer in Chinese (用中文回答)" : "answer in English, not in Chinese"}.`;
// Voice-direct (voice-direct.js): the user's own microphone is the trigger, so no cue is spoken and the run's text is context.
export const LISTEN_NOTE = "The user talks to you directly by voice; the text above is context. Act on what they say: " +
  "call the next tool, or, when the task is done, give the final answer in one or two sentences in the language they speak, " +
  "stating the result itself. If what they said could mean two different things, ask one short question first. " +
  `Speech recognition often mishears product names; when a heard word sounds like one of these, the user most likely means it: ${BUILTIN_NAMES.join(", ")}.`;

export class DoubaoBrain {
  // deps (tests): WebSocket, cue() -> PCM Buffer, pace (ms between audio packets).
  constructor(cfg, deps = {}) {
    this.name = cfg.name;
    this.model = cfg.model || DOUBAO_MODEL;
    this.apiKey = resolveApiKey(cfg);
    this.url = cfg.baseUrl || URL_BASE; // the app may store an empty baseUrl
    this.voice = cfg.voice || realtimeSpeaker(cfg.speech) || VOICE; // a provider pin, else the picked Doubao voice
    this.speech = cfg.speech ?? null; // agent.voice (voiceconf.js): a Doubao voice and the pace
    this.WS = deps.WebSocket ?? globalThis.WebSocket;
    this.cue = deps.cue ?? (() => cuePcm({ file: cfg.cue }));
    this.pace = deps.pace ?? 20;
    this.stateful = true; // one session per run, fed only what is new (loop.js view)
    this.ws = null;
    this.sent = 0;
    this.handlers = null;
    this.video = cfg.video === false ? null : { fps: Math.min(cfg.video?.fps ?? 1, 2), maxWidth: cfg.video?.maxWidth ?? 1024, ...(cfg.video?.minTiles != null && { minTiles: cfg.video.minTiles }) };
    this.usage = { prompt: 0, response: 0, image: 0, turns: 0, visionMs: 0, audioMs: 0 };
    this.idleMs = cfg.idleMs ?? 45000;
    this.direct = false; // voice-direct.js: the microphone streams in (sendAudio) and starts the replies itself
    this.muted = true;
    this.backlog = []; // direct: what the user's speech started while no turn waited, for the next turn
    this.onLive = null; // direct: every message, for the subtitles (input transcription)
  }

  // Microphone audio (base64 PCM16, 16 kHz mono) into the session, in the API's 20 ms packets; false without one.
  sendAudio(data) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    if (this.muted) { this.ws.send(JSON.stringify({ type: "input_audio_unmute.commit" })); this.muted = false; }
    const pcm = Buffer.from(data, "base64");
    for (let i = 0; i < pcm.length; i += PACKET) this.ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: pcm.subarray(i, i + PACKET).toString("base64") }));
    return true;
  }

  // The take ended: close the utterance now and mute (the upstream needs a mute rather than silence that stops).
  endAudio() {
    if (!this.ws || this.ws.readyState !== 1 || this.muted) return;
    this.ws.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
    this.ws.send(JSON.stringify({ type: "input_audio_mute.commit" }));
    this.muted = true;
  }

  addUsage(u) {
    const d = u?.duration_details;
    if (!d) return;
    Object.assign(this.usage, { turns: this.usage.turns + 1, visionMs: this.usage.visionMs + (d.vision_duration_ms ?? 0), audioMs: this.usage.audioMs + (d.audio_duration_ms ?? 0) });
  }

  // The session declares frame_format JPEG (connect), and the gateway takes only frames in that format.
  acceptsFrame(mimeType) { return /jpe?g/i.test(mimeType ?? ""); }

  // One video frame (base64) into the open session; false when there is none, the frame is not JPEG, or
  // it comes sooner than 500 ms after the last one.
  sendFrame(data, mimeType = "image/png") {
    if (!this.ws || this.ws.readyState !== 1 || !this.acceptsFrame(mimeType)) return false;
    const now = Date.now();
    if (now - (this.frameAt ?? 0) < FRAME_GAP_MS) return false;
    this.ws.send(JSON.stringify({ type: "input_image_buffer.append", image: data }));
    this.frameAt = now;
    return true;
  }

  // The system prompt, then the run so far as text (newest kept when it is long), then how to read the cue.
  instructions(messages) {
    const system = messages.find((m) => m.role === "system")?.content ?? "";
    let past = messages.filter((m) => m.role !== "system").map(line).join("\n");
    if (past.length > HISTORY_CHARS) past = `…${past.slice(-HISTORY_CHARS)}`;
    // The newest user message again, on its own: as one line of the history, a check sent back after an answer
    // ("do it in the app first") was answered with small talk instead of the work (2026-12-20).
    const last = messages.at(-1)?.role === "user" ? textOf(messages.at(-1).content) : "", self = selfAsk(messages);
    const voice = [VOICE_NOTE, paceNote(this.speech)].filter(Boolean).join(" ");
    if (this.direct) return [spokenBase(system), this.video && VIDEO_NOTE, voice, `## The run so far\n${past}`, LISTEN_NOTE].filter(Boolean).join("\n\n");
    return [spokenBase(system), this.video && VIDEO_NOTE, voice, `## The run so far\n${past}`, last && `## Act on this now\n${last}`, self ? selfNote(self) : CUE_NOTE].filter(Boolean).join("\n\n");
  }

  session(messages, tools) {
    return {
      model: this.model,
      instructions: this.instructions(messages),
      audio: { input: { format: { type: "pcm", rate: 16000 } }, output: { format: { type: "pcm_s16le", rate: 24000 }, voice: this.voice } },
      tools: selfAsk(messages) ? [] : tools.map((t) => ({ type: "function", name: t.function.name, description: t.function.description, parameters: t.function.parameters })),
    };
  }

  // Why the handshake failed: a WebSocket error carries no HTTP status, so the same request is sent once over HTTPS
  // and its status and error text are named (401/403: the key; an unreachable host: nothing), for fallback.js.
  async refused() {
    try {
      const res = await fetch(this.url.replace(/^ws/, "http"), { headers: { "X-Api-Key": this.apiKey }, signal: AbortSignal.timeout(3000) });
      return ` (HTTP ${res.status} ${(await res.text()).slice(0, 160)})`;
    } catch { return ""; }
  }

  async connect(messages, tools) {
    if (this.ws) return;
    if (typeof this.WS !== "function") throw new Error(`${this.name}: live video needs Node 22 or later (this is Node ${process.versions.node})`);
    if (!this.apiKey) throw new Error(`${this.name}: no API key; paste a Doubao speech API key in Settings`);
    const ws = new this.WS(this.url, { headers: { "X-Api-Key": this.apiKey } });
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => this.refused().then((why) => fail(new Error(`${this.name}: websocket failed${why}`))); });
    ws.send(JSON.stringify({ type: "session.create", session: this.session(messages, tools), ...(this.video && { extension: { video: { frame_format: "JPEG", frame_rate: 2 } } }) }));
    await new Promise((ok, fail) => {
      ws.onmessage = async (m) => { const v = JSON.parse(await text(m.data)); if (v.type === "session.created") ok(); else if (v.type === "error") fail(new Error(`${this.name}: ${describe(v)}`)); };
      ws.onclose = (e) => fail(new Error(`${this.name}: closed during setup (${e.code} ${e.reason})`));
    });
    ws.onmessage = async (m) => {
      const v = JSON.parse(await text(m.data));
      this.track(v); this.onVoice?.(v); this.onLive?.(v);
      if (this.handlers) this.handlers(v);
      else if (this.direct && /^response\.(output_text|function_call_arguments)\.done$|^response\.canceled$/.test(v.type ?? "")) this.backlog.push(v);
    };
    ws.onclose = (e) => { this.ws = null; this.handlers?.({ type: "closed", reason: `${e.code} ${e.reason}` }); };
    if (this.closed) { ws.close(); throw new Error(`${this.name}: closed`); }
    ws.send(JSON.stringify({ type: "input_audio_mute.commit" }));
    this.muted = true;
    this.backlog = [];
    this.ws = ws;
    this.frameAt = null;
    this.sent = messages.length; // all of it is in the instructions
  }

  // A reply runs from response.created until response.done, which comes only after its voice has played
  // (seconds after its text). A cue spoken meanwhile was not taken as a new utterance (a run waited 70 s
  // for the idle cue, 2026-12-20), so speak() first cancels a reply that is still running.
  track(v) {
    if (v.type === "response.created") this.replying = true;
    if (v.type === "response.done" || v.type === "response.canceled") {
      this.replying = false;
      this.replyEnded?.();
      if (v.type === "response.done") this.addUsage(v.response?.usage);
    }
  }

  // The start signal: end a running reply, unmute, the cue at real-time pace, end of utterance, mute again.
  async speak() {
    const pcm = await this.cue();
    const send = (v) => this.ws?.send(JSON.stringify(v));
    if (this.replying) {
      const ended = new Promise((r) => { this.replyEnded = r; setTimeout(r, 3000); });
      send({ type: "response.cancel" });
      await ended;
      this.replyEnded = null;
    }
    send({ type: "input_audio_unmute.commit" });
    for (let i = 0; i < pcm.length && this.ws; i += PACKET) {
      send({ type: "input_audio_buffer.append", audio: pcm.subarray(i, i + PACKET).toString("base64") });
      if (this.pace) await new Promise((r) => setTimeout(r, this.pace));
    }
    send({ type: "input_audio_buffer.commit" });
    send({ type: "input_audio_mute.commit" });
    this.muted = true;
  }

  // Send what is new since the last turn, then collect the model's answer.
  async turn({ messages, tools, signal, onText, onToolCall }) {
    const t0 = Date.now();
    const reconnect = !this.ws;
    let off;
    const aborted = new Promise((_, fail) => {
      if (signal?.aborted) return fail(signal.reason);
      off = () => fail(signal.reason);
      signal?.addEventListener("abort", off, { once: true });
    });
    try { await Promise.race([this.connect(messages, tools), aborted]); } finally { signal?.removeEventListener("abort", off); }
    aborted.catch(() => {});
    const fresh = reconnect ? [] : messages.slice(this.sent);
    this.sent = messages.length;
    const results = fresh.filter((m) => m.role === "tool").map((m) => ({ call_id: m.tool_call_id, role: "tool", content: [{ type: "input_text", text: clip(textOf(m.content)) }] }));
    const said = fresh.filter((m) => m.role === "user");
    // Direct: words the session heard as speech (kind "voice") are already in it; only typed ones need the cue.
    const typed = this.direct ? said.filter((m) => m.meta?.kind !== "voice") : said;
    const hear = this.direct && reconnect; // the first turn waits for the user's speech
    for (const m of said) for (const img of images(m.content)) this.ws.send(JSON.stringify({ type: "input_image_buffer.append", image: img }));
    if (results.length) this.ws.send(JSON.stringify({ type: "conversation.item.create", items: results }));
    if (said.length) this.ws.send(JSON.stringify({ type: "session.update", session: this.session(messages, tools) }));
    let out = "";
    let firstTokenMs = null;
    const calls = [];
    return new Promise((ok, fail) => {
      // A session that goes quiet gets the cue once more; a second silence fails the turn instead of hanging.
      let nudged = false;
      let idle = null;
      const arm = () => {
        clearTimeout(idle);
        idle = setTimeout(() => {
          if (nudged || hear) return end(null, new Error(hear ? `${this.name}: no speech heard` : `${this.name}: no answer for ${Math.round(this.idleMs / 1000)} s`));
          nudged = true;
          this.speak().catch((e) => end(null, e));
          arm();
        }, this.idleMs);
      };
      const end = (v, e) => { clearTimeout(idle); this.handlers = null; signal?.removeEventListener("abort", abort); e ? fail(e) : ok(v); };
      const abort = () => { this.ws?.close(); this.ws = null; end(null, signal.reason); };
      signal?.addEventListener("abort", abort, { once: true });
      const done = (finishReason, final) => end({ text: (final ?? out).trim(), toolCalls: calls, finishReason, ms: Date.now() - t0, firstTokenMs });
      this.handlers = (v) => {
        if (v.type === "closed") return end(null, new Error(`${this.name}: session closed (${v.reason})`));
        if (v.type === "error") return end(null, new Error(`${this.name}: ${describe(v)}`));
        arm();
        if (v.type === "response.output_text.delta" && v.delta) { firstTokenMs ??= Date.now() - t0; out += v.delta; onText?.(v.delta); }
        // A reply cut short (our cue, or the server's own barge-in) is replaced by the next one.
        if (v.type === "response.canceled") out = "";
        if (v.type === "response.function_call_arguments.done") {
          firstTokenMs ??= Date.now() - t0;
          for (const it of v.items ?? []) {
            const call = { id: it.call_id, type: "function", function: { name: it.name, arguments: it.arguments || "{}" } };
            calls.push(call);
            onToolCall?.(call, calls.length - 1);
          }
          return done("tool_calls");
        }
        // Its text is the whole reply, also what was said before a tool call in an earlier turn: the deltas of
        // this turn are the answer, and the full text only stands in when none came.
        if (v.type === "response.output_text.done") done("stop", out || v.text || "");
      };
      arm();
      for (const v of this.backlog.splice(0)) this.handlers?.(v);
      if (this.handlers && ((reconnect && !this.direct) || typed.length)) this.speak().catch((e) => end(null, e));
    });
  }

  // Ends the session; also one still being set up, which closes itself when setup completes.
  close() {
    this.closed = true;
    try { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: "session.close" })); } catch { /* closing anyway */ }
    this.ws?.close();
    this.ws = null;
  }
}

const describe = (v) => [v.error?.code, v.error?.message ?? v.error?.type].filter(Boolean).join(" ") || JSON.stringify(v);
const clip = (s) => (s.length > RESULT_CHARS ? `${s.slice(0, RESULT_CHARS)}…` : s);

function textOf(content) {
  if (typeof content === "string") return content;
  return (content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
}

// JPEG images of a message, as base64 (the session takes JPEG frames only).
function images(content) {
  if (typeof content === "string") return [];
  return content.map((c) => /^data:image\/jpe?g;base64,(.*)$/.exec(c.image_url?.url ?? "")?.[1]).filter(Boolean);
}

function line(m) {
  if (m.role === "user") return `User: ${textOf(m.content)}`;
  if (m.role === "tool") return `Tool result: ${clip(textOf(m.content))}`;
  const calls = (m.tool_calls ?? []).map((c) => `${c.function.name}(${c.function.arguments})`).join(", ");
  return `You: ${textOf(m.content ?? "")}${calls ? ` [called ${calls}]` : ""}`;
}

async function text(data) { return typeof data === "string" ? data : Buffer.from(await data.arrayBuffer?.() ?? data).toString("utf8"); }
