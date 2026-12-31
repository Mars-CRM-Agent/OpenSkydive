// Realtime brain (optional, disabled by default): Gemini Live over a WebSocket, behind the same
// turn() interface as ChatBrain. The session is stateful, so each turn sends only what is new
// since the last one: user text and screenshots as client content, tool results as tool
// responses. Enable with `agent.realtime: true` and a provider like
//   { "name": "gemini-live", "realtime": "gemini-live", "model": "gemini-3.1-flash-live-preview",
//     "apiKeyEnv": "GEMINI_API_KEY" }
// Live models answer in audio only (TEXT is refused at setup), so the default is AUDIO with
// output transcription, which arrives as the text stream. Smoke-tested 2026-12-15 on
// gemini-3.1-flash-live-preview: three tool calls in the first turn, final answer in the second.
// Live video (on unless the provider sets `"video": false`; `{ "fps": 1, "maxWidth": 1024, "minTiles": 0 }` tunes
// it): while a run works on an app, video.js streams its window into the session as realtimeInput
// video frames (from the helper's ScreenCaptureKit stream). Live takes video into a user turn only:
// frames that arrive while a tool call waits are ignored by the answer to its tool response. So when
// new frames arrived since the last user turn, the tool responses are followed by a short user turn
// (VIDEO_TURN) that carries the newest frame inline; its answer replaces the interrupted one (the
// same path as a steer). The inline copy is what makes the model see it: realtimeInput is not
// ordered against client content, and a user turn that relied on the streamed frame alone read a
// code word shown only in the frame 3 to 5 times in 10, against 9 in 10 with the frame inline
// (2026-12-17, gemini-3.1-flash-live-preview, TextEdit). Frames never trigger a turn themselves, and
// the session uses a sliding context window, since audio-video sessions end after about 2 minutes
// without one.
// Mars-Live (`"realtime": "mars-live"`, added by the account for a running plan, docs/account.md) opens the
// account's hosted live session at baseUrl with the device token as a bearer header, never in the URL.
// Its refusals are close codes 4000 + an HTTP status (4401 sign in again, 4402 no plan or credits used up)
// with the message to show as the reason.
// Voice (src/agent/audio.js): while a run works, the user's microphone can stream into the same session
// (sendAudio). Live's own voice activity detection turns speech into a user turn, and its input transcription
// is only shown. Speech while tool calls wait cancels them (toolCallCancellation, measured 2026-12-18): the
// steps still running are aborted through onCancel, their responses are not sent, and the answer to the
// speech, which may arrive while no turn waits, is kept (backlog) and read by the next turn.
// Its voice (the AUDIO answer, PCM16 24 kHz) is the user's spoken feedback: every message goes to onVoice
// (voiceout.js), and VOICE_NOTE tells the model how to speak.
import { resolveApiKey } from "../config.js";
import { VOICE_NOTE, spokenBase } from "./voiceout.js";
import { speechConfig, paceNote } from "./voiceconf.js"; import { takePreopen, whenOpen } from "./live-preopen.js"; import { openLate, takeLate } from "./live-late.js";
import { CLOCK_NOTE } from "./frame-clock.js";
import { askFresh, joinSpoken, endGeneration } from "./realtime-turn.js";

const URL_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

export class RealtimeBrain {
  constructor(cfg) {
    this.name = cfg.name;
    this.model = cfg.model.startsWith("models/") ? cfg.model : `models/${cfg.model}`;
    this.apiKey = resolveApiKey(cfg);
    this.modality = cfg.responseModality ?? "AUDIO";
    this.url = cfg.baseUrl || URL_BASE; // the app may store an empty baseUrl
    this.hosted = cfg.realtime === "mars-live";
    this.grid = true; // writes places on a picture on a 0-1000 grid, told pixels or not (point/mark-state.js gridOf)
    this.speech = cfg.speech ?? null; // agent.voice {name, pace} (voiceconf.js)
    this.ws = null;
    this.sent = 0; // messages already in the session
    this.handlers = null;
    this.video = cfg.video === false ? null : { fps: cfg.video?.fps ?? 1, maxWidth: cfg.video?.maxWidth ?? 1024, ...(cfg.video?.minTiles != null && { minTiles: cfg.video.minTiles }) };
    this.usage = { prompt: 0, response: 0, image: 0, turns: 0 }; // summed over the run's generations
    this.replyMs = cfg.replyMs ?? 15000; // silence after a tool result before a new session is asked (turn below)
    this.idleMs = cfg.idleMs ?? 45000; // silence while waiting for an answer before a nudge (turn below)
    this.backlog = []; // Live messages that arrived while no turn waited (an answer to speech)
    this.cancelled = new Set(); // tool call ids Live cancelled: their responses are not sent
    this.onLive = null; // every Live message, for the voice route (input transcription)
    this.onCancel = null; // Live cancelled the calls whose steps are running (the user spoke)
    this.onVoice = null; // every Live message, for the spoken feedback (voiceout.js)
    this.nameNote = null; // a note of app and site names for a session that hears the user (voice/names.js nameHint)
    this.listen = false; // voice-direct.js: the first turn waits for the user's speech instead of asking with text
  }

  // The take ended (voice-direct.js): Live closes the spoken turn without waiting for silence.
  endAudio() { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } })); }

  // Microphone audio (base64 PCM16, 16 kHz mono) into the open session; false while there is none.
  sendAudio(data) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify({ realtimeInput: { audio: { data, mimeType: AUDIO_MIME } } }));
    return true;
  }

  // A Live message: cancelled calls are noted, and one that no turn waits for is kept for the next turn. The
  // backlog starts with something said or done: the bare turnComplete that follows a toolCall belongs to the
  // turn that call ended, and would end the next turn empty.
  receive(v) {
    this.addUsage(v.usageMetadata);
    joinSpoken(this, v);
    this.onVoice?.(v);
    this.onLive?.(v);
    for (const id of v.toolCallCancellation?.ids ?? []) this.cancelled.add(id);
    if (this.handlers) return this.handlers(v);
    if (v.toolCallCancellation) this.onCancel?.(); if (takeLate(this, v)) return; // late words of the last answer: live-late.js
    const sc = v.serverContent;
    const content = v.toolCall || v.toolCallCancellation || sc?.interrupted || sc?.modelTurn || sc?.outputTranscription || sc?.inputTranscription;
    if (content || (this.backlog.length && sc)) this.backlog.push(v);
    if (this.backlog.length > 200) this.backlog.shift();
  }

  // Live reports each generation's use in usageMetadata, next to its turnComplete (which comes after
  // a toolCall, so after the turn ended here). promptTokenCount is the whole context then, so a
  // video frame (60 IMAGE tokens at 1024 px, measured 2026-12-18) is paid again in every later
  // generation of the session: the sum is what the run is billed for input.
  addUsage(u) {
    if (!u) return;
    const image = (u.promptTokensDetails ?? []).filter((d) => /IMAGE|VIDEO/.test(d.modality)).reduce((n, d) => n + (d.tokenCount ?? 0), 0);
    Object.assign(this.usage, { prompt: this.usage.prompt + (u.promptTokenCount ?? 0), response: this.usage.response + (u.responseTokenCount ?? 0), image: this.usage.image + image, turns: this.usage.turns + 1 });
    if (this.hosted) { // Mars-Live bills each generation by these counts (credit-cap.js reads them)
      const c = liveCredits(u);
      this.liveSpend = { spent: Math.round(((this.liveSpend?.spent ?? 0) + c) * 1000) / 1000, last: c };
    }
    this.onUsage?.(u, this.usage.turns);
  }

  // One video frame (base64 JPEG or PNG) into the open session; false while there is none.
  sendFrame(data, mimeType = "image/png") {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify({ realtimeInput: { video: { data, mimeType } } }));
    this.frameAt = Date.now(); // a frame the next user turn takes in
    this.frame = { mimeType, data };
    return true;
  }

  async connect(messages, tools) {
    if (this.ws) return;
    // Node gained a global WebSocket in 22; the apps bundle a newer Node, a CLI install may run 20.
    if (typeof globalThis.WebSocket !== "function") throw new Error(`${this.name}: live video needs Node 22 or later (this is Node ${process.versions.node})`);
    const ws = takePreopen(this) ?? (this.hosted // a socket voice-direct opened during its check (live-preopen.js)
      ? new WebSocket(this.url, { headers: { authorization: `Bearer ${this.apiKey ?? ""}` } })
      : new WebSocket(`${this.url}?key=${encodeURIComponent(this.apiKey ?? "")}`));
    await whenOpen(ws, this.name);
    this.onOpen?.(); // runs.js logs each live session opened (the live gate's evidence, live-gate.js)
    const base = messages.find((m) => m.role === "system")?.content;
    const system = base && [this.modality === "AUDIO" ? spokenBase(base) : base, this.video && VIDEO_NOTE, this.modality === "AUDIO" && [VOICE_NOTE, paceNote(this.speech)].filter(Boolean).join(" ")].filter(Boolean).join("\n\n");
    const setup = {
      model: this.model,
      generationConfig: { responseModalities: [this.modality], ...(this.modality === "AUDIO" && speechConfig(this.speech)) },
      ...(this.modality === "AUDIO" && { outputAudioTranscription: {} }),
      inputAudioTranscription: {}, // what the user says into the session, shown while they speak
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: SILENCE_MS } },
      ...(this.video && { contextWindowCompression: { slidingWindow: {} } }),
      ...(system && { systemInstruction: { parts: [{ text: system }] } }),
      tools: [{ functionDeclarations: tools.map((t) => ({ name: t.function.name, description: t.function.description, parameters: t.function.parameters })) }],
    };
    ws.send(JSON.stringify({ setup }));
    await new Promise((ok, fail) => {
      ws.onmessage = async (m) => { const v = JSON.parse(await text(m.data)); if (v.setupComplete) ok(); };
      ws.onclose = (e) => fail(closeError(this.name, e, "closed during setup"));
    });
    ws.onmessage = async (m) => { const v = JSON.parse(await text(m.data)); if (this.ws === ws) this.receive(v); }; // a session closed by a steer or Stop
    ws.onclose = (e) => { if (this.ws !== ws) return; this.ws = null; this.handlers?.({ closed: { code: e.code, reason: e.reason } }); }; // speaks only for itself
    if (this.closed) { ws.close(); throw new Error(`${this.name}: closed`); }
    this.ws = ws;
    this.frameAt = null; // frames of an earlier session are not in this one
    this.backlog = [];
    this.cancelled.clear();
    this.sent = messages.findIndex((m) => m.role !== "system");
  }

  // A server restarting (1012, as a Mars-Live rollout ends a session) or asking to try again (1013) ends the session,
  // not the task: the turn opens one new session, which gets the run so far as text (connect resets `sent`), and asks
  // again. Any other close, or a second restart in the same turn, fails the turn.
  // So does a session that says nothing at all to a tool result: 3 of 1138 answers to a drawing never came, two after
  // the nudge as well, while the slowest of the others took 8.5 s (macOS and Windows, 2026-12-26).
  async turn(args) {
    // An empty first answer gets a new session once (realtime-turn.js).
    try { return await askFresh(this, args); } catch (e) {
      if (!(e.silent || RESTART_CODES.includes(e.closeCode)) || args.signal?.aborted || this.closed) throw e;
      return this.ask(args);
    }
  }

  // Send the messages added since the last turn, then collect the model's answer.
  async ask({ messages, tools, signal, onText, onToolCall }) {
    const t0 = Date.now(); this.late = null; this.answerAt = null; // when this turn's answer began (voice-direct.js unheard)
    const reconnect = !this.ws;
    // Session setup takes about a second; stop and steer must not wait for it.
    let off;
    const aborted = new Promise((_, fail) => {
      if (signal?.aborted) return fail(signal.reason);
      off = () => fail(signal.reason);
      signal?.addEventListener("abort", off, { once: true });
    });
    try { await Promise.race([this.connect(messages, tools), aborted]); } finally { signal?.removeEventListener("abort", off); }
    aborted.catch(() => {});
    const fresh = messages.slice(this.sent);
    this.sent = messages.length;
    // A new session (first turn, or after an interrupt closed the old one) has no pending tool
    // calls, so earlier tool results travel as user text instead of tool responses.
    const responses = reconnect ? [] : fresh.filter((m) => m.role === "tool" && !this.cancelled.has(m.tool_call_id)).map((m) => ({ id: m.tool_call_id, name: this.names?.[m.tool_call_id] ?? "tool", response: { result: m.content } }));
    // Words heard in this session (kind "voice") are already in it as audio.
    const parts = fresh.filter((m) => (m.role === "user" && (reconnect || m.meta?.kind !== "voice")) || (reconnect && m.role === "tool"))
      .flatMap((m) => (m.role === "tool" ? [{ text: `Tool result: ${m.content}` }] : toParts(m.content)));
    if (this.video && this.frameAt && responses.length && !parts.length) parts.push({ text: VIDEO_TURN });
    // Listening (voice-direct.js): the run's text is context only; the user's speech completes the turn. The names go right
    // beside it: at either end of the long system instruction the model still heard "Temu" as 积木 (bench brain.js).
    const hear = this.listen && reconnect; // once: a session reopened later in the run goes on as usual
    this.listen = false;
    if (hear && this.nameNote) parts.push({ text: this.nameNote });
    // The newest frame rides in the user turn itself: realtimeInput is not ordered against client
    // content, and a turn sent after a frame took it in only 3 to 5 times in 10 (TextEdit code word).
    if (parts.length && this.frameAt) { parts.push({ inlineData: this.frame }); this.frameAt = null; }
    if (responses.length) this.ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
    if (parts.length) this.ws.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts }], turnComplete: !hear } }));
    if (process.env.OPENSKYDIVE_LIVE_TRACE === "1") this.onTrace?.(`sent ${responses.length} tool responses, user turn: ${JSON.stringify(parts.map((p) => p.text ?? "[frame]")).slice(0, 600)}`);
    let out = "";
    let firstTokenMs = null;
    const calls = [];
    // Tool responses plus new user input in one turn yield two completions; the first is empty.
    let interrupted = responses.length > 0 && parts.length > 0;
    // Nothing sent: the turn waits for the answer to speech, which comes soon or not at all.
    const quiet = (!responses.length && !parts.length) || hear;
    this.names ??= {};
    return new Promise((ok, fail) => {
      // Live sometimes goes silent while we wait (a run on Notes, 2026-12-18: an empty completion, then nothing
      // until the server closed the session for "client inactivity" 130 s later). After idleMs without a message
      // we nudge once with a user turn; a second silence ends the turn with an error instead of a hung run.
      let nudged = false;
      let idle = null;
      const arm = () => {
        clearTimeout(idle);
        const dead = responses.length > 0 && firstTokenMs == null && !nudged;
        idle = setTimeout(() => {
          if (dead) {
            if (this.ws) this.ws.onmessage = this.ws.onclose = null; // a late word of it is not for the new session
            this.ws?.close(); this.ws = null;
            return end(null, Object.assign(new Error(`${this.name}: no answer for ${Math.round(this.replyMs / 1000)} s`), { silent: true }));
          }
          if (nudged || hear) return end(null, new Error(hear ? `${this.name}: no speech heard` : `${this.name}: no answer for ${Math.round(this.idleMs / 1000)} s`));
          nudged = true;
          interrupted = false;
          this.ws?.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: NUDGE }] }], turnComplete: true } }));
          arm();
        }, dead ? this.replyMs : quiet && !nudged && !hear ? Math.min(this.idleMs, 15000) : this.idleMs);
      };
      const end = (v, e) => { clearTimeout(idle); this.handlers = null; openLate(this, v); signal?.removeEventListener("abort", abort); e ? fail(e) : ok(v); };
      arm();
      const abort = () => { endGeneration(this); this.ws?.close(); this.ws = null; end(null, signal.reason); };
      signal?.addEventListener("abort", abort, { once: true });
      this.handlers = (v) => {
        if (v.closed) return end(null, closeError(this.name, v.closed));
        arm();
        const sc = v.serverContent;
        // OPENSKYDIVE_LIVE_TRACE=1 (benches only): what Live says it heard and what it said, to find where a turn's words came from.
        if (process.env.OPENSKYDIVE_LIVE_TRACE === "1" && (sc?.inputTranscription?.text || sc?.outputTranscription?.text)) this.onTrace?.(sc.inputTranscription?.text ? `heard "${sc.inputTranscription.text}"` : `said "${sc.outputTranscription.text}"`);
        const delta = (sc?.modelTurn?.parts ?? []).map((p) => p.text ?? "").join("") + (sc?.outputTranscription?.text ?? "");
        if (delta) { firstTokenMs ??= Date.now() - t0; this.answerAt ??= Date.now(); out += delta; onText?.(delta); }
        for (const fc of v.toolCall?.functionCalls ?? []) {
          firstTokenMs ??= Date.now() - t0;
          const call = { id: fc.id ?? `rt_${calls.length}_${Date.now().toString(36)}`, type: "function", function: { name: fc.name, arguments: JSON.stringify(fc.args ?? {}) } };
          this.names[call.id] = fc.name;
          calls.push(call);
          onToolCall?.(call, calls.length - 1);
        }
        // A generation cut short by our new input reports interrupted, and its turnComplete
        // carries nothing: the answer to the new input follows, so wait for that one.
        // Text it said before the cut belongs to the dropped generation, not to the answer.
        if (sc?.interrupted || v.toolCallCancellation) { interrupted = true; out = ""; this.answerAt = null; return; }
        if (sc?.turnComplete && !out && !calls.length && interrupted) { interrupted = false; return; }
        // Live waits for tool responses after a toolCall, so that ends this turn too.
        if (sc?.turnComplete || v.toolCall) end({ text: out.trim(), toolCalls: calls, finishReason: v.toolCall ? "tool_calls" : "stop", ms: Date.now() - t0, firstTokenMs });
      };
      for (const v of this.backlog.splice(0)) this.handlers?.(v);
    });
  }

  // Ends the session; also one still being set up, which closes itself when setup completes.
  close() { this.closed = true; this.onLive = this.onCancel = this.onVoice = null; this.ws?.close(); this.ws = null; }
}

// Close codes that end a session but not the task (turn).
export const RESTART_CODES = [1012, 1013];

export const AUDIO_MIME = "audio/pcm;rate=16000";
// The pause that ends a spoken turn (Live's default measured about 1.2 s on 2026-12-18).
export const SILENCE_MS = 500;

export const NUDGE = "(Continue with the task.)";

// Mars-Live's price, US$ per million tokens by modality (Mars_CRM live_relay/meter.rs LIVE_RATES, 2026-12-25), and
// credits = US$ x 300 (pricing: 3x markup, 100 credits a dollar). As meter.rs usage_of does, a modality not here and
// tokens the details do not list are priced at the dearest rate of their side (audio); thinking and the tool-use prompt at text rates.
const LIVE_IN = { TEXT: 0.75, AUDIO: 3.0, IMAGE: 1.0, VIDEO: 1.0 }, LIVE_OUT = { TEXT: 4.5, AUDIO: 12.0 };
export function liveCredits(u) {
  const side = (total, list, rates) => {
    let listed = 0, usd = 0;
    for (const d of list ?? []) { listed += d.tokenCount ?? 0; usd += (d.tokenCount ?? 0) * (rates[d.modality] ?? rates.AUDIO); }
    return usd + Math.max(0, (total ?? 0) - listed) * rates.AUDIO;
  };
  const usd = (side(u?.promptTokenCount, u?.promptTokensDetails, LIVE_IN) + side(u?.responseTokenCount, u?.responseTokensDetails, LIVE_OUT) +
    (u?.thoughtsTokenCount ?? 0) * LIVE_OUT.TEXT + (u?.toolUsePromptTokenCount ?? 0) * LIVE_IN.TEXT) / 1e6;
  return Math.round(usd * 300 * 1000) / 1000;
}

// One generation's usageMetadata as a log phrase: "in 12034 (TEXT 9800, IMAGE 1200, AUDIO 1034) out 210 (AUDIO 180, TEXT 30)".
export function liveUsage(u) {
  const parts = (list) => (list ?? []).map((d) => `${d.modality} ${d.tokenCount ?? 0}`).join(", ");
  const side = (n, list) => `${n ?? 0}${list?.length ? ` (${parts(list)})` : ""}`;
  return `in ${side(u.promptTokenCount, u.promptTokensDetails)} out ${side(u.responseTokenCount, u.responseTokensDetails)}${u.cachedContentTokenCount ? ` cached ${u.cachedContentTokenCount}` : ""}${u.thoughtsTokenCount ? ` thoughts ${u.thoughtsTokenCount}` : ""}${u.toolUsePromptTokenCount ? ` tool ${u.toolUsePromptTokenCount}` : ""}`;
}

export const VIDEO_TURN = "(Tool results are in; the live video shows the app as it is now. Continue.)";

export const VIDEO_NOTE = "Live video: once you have read or acted on an app, you also receive its window as video " +
  "frames, about one per second, showing it as it is now. Use them to see what changed and whether a step worked, " +
  "and observe again only when you need element numbers or a screenshot to click pixels on: pixel coordinates " +
  "always refer to the last screenshot an observe or action returned, never to a video frame. " + CLOCK_NOTE;

// A hosted refusal (4401/4402) reads as its reason, with code "no_plan" for 4402 as a task without a plan has.
function closeError(name, e, what = "session closed") {
  if (e.code === 4402 || e.code === 4401) return Object.assign(new Error(e.reason || `${name}: ${what} (${e.code})`), { code: e.code === 4402 ? "no_plan" : "signed_out" });
  return Object.assign(new Error(`${name}: ${what} (${e.code} ${e.reason})`), { closeCode: e.code });
}

async function text(data) { return typeof data === "string" ? data : Buffer.from(await data.arrayBuffer?.() ?? data).toString("utf8"); }

function toParts(content) {
  if (typeof content === "string") return [{ text: content }];
  return content.map((c) => {
    if (c.type === "text") return { text: c.text };
    const m = /^data:([^;]+);base64,(.*)$/.exec(c.image_url.url);
    return { inlineData: { mimeType: m[1], data: m[2] } };
  });
}
