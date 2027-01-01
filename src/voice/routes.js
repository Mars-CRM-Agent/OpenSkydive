// HTTP routes for local voice models, used by Settings > Voice and the command bar on macOS and Windows:
//   GET  /voice/models                      runtime, models, their install state and download progress
//   POST /voice/models/install  {id}        download (the runtime too, the first time); returns at once
//   POST /voice/models/cancel   {id}        stop a download
//   POST /voice/models/remove   {id}        delete a downloaded model, forget an added one
//   POST /voice/models/add      {name, url, sha256?} | {name, path}   add a model by link or folder
//   POST /voice/models/load     {id}        load the model now, so the first take starts without a wait
//   WS   /voice/stream?model=<id>           binary frames: Float32 LE samples, 16 kHz mono; text "Done"
//                                           ends the audio. Text frames back: {text, segment, is_final, endpoint?,
//                                           is_eof} as sherpa-onnx's server sends, or {error}. model=mars
//                                           is Mars Voice (mars.js), with &locale= and &phrases=; with
//                                           &fallback=auto|<id> it moves to an on-device model when Mars
//                                           Voice fails (fallback.js), announced by one {notice, model} frame;
//                                           with &prefer=local as well it starts on that on-device model and
//                                           uses Mars Voice only when the model cannot open (local-first.js).
import { acceptWebSocket } from "./ws.js";
import { MARS_VOICE, openMarsVoice } from "./mars.js";
import { openHttpStt } from "./http-stt.js";
import { openWithFallback, pickFallback } from "./fallback.js";
import { openLocalFirst } from "./local-first.js";
import { level } from "./gate.js";
import { SPEECH } from "./speech-log.js";
import { localPhrases, phrasesWithNames } from "./names.js";
import { noteHearing } from "./alt-hearing.js";

// Speech onset and the first words of a take, logged once each, so the time from speaking to the first text
// and to the first action (agent/early.js) can be read from the service log.
const ONSET_LEVEL = 0.01;

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function json(res, code, value) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

export async function voiceRoute(req, res, url, voice) {
  try {
    if (url.pathname === "/voice/models" && req.method === "GET") return json(res, 200, voice.list());
    if (req.method !== "POST") return json(res, 404, { error: "not found" });
    const b = await body(req);
    switch (url.pathname) {
      case "/voice/models/install": voice.install(b.id); break;
      case "/voice/models/cancel": voice.cancel(b.id); break;
      case "/voice/models/remove": voice.remove(b.id); break;
      case "/voice/models/add": return json(res, 200, { id: voice.add(b), ...voice.list() });
      case "/voice/models/load": await voice.ready(b.id); break;
      default: return json(res, 404, { error: "not found" });
    }
    return json(res, 200, voice.list());
  } catch (e) {
    return json(res, 400, { error: e.message });
  }
}

/** The HTTP server's "upgrade" handler for /voice/stream. Returns false for any other path. */
export function voiceUpgrade(req, socket, url, voice, log = () => {}, account = null, onHeard = () => {}, speech = SPEECH, sttUrl = null) {
  if (url.pathname !== "/voice/stream") return false;
  const ws = acceptWebSocket(req, socket);
  if (!ws) return true;
  const id = url.searchParams.get("model") ?? "";
  let stream = null, closed = false, onset = 0, worded = false;
  const pending = [], ear = speech.stream();
  const opened = Date.now();
  ws.on("close", () => { closed = true; stream?.close(); });
  ws.on("message", (m) => {
    if (typeof m === "string") {
      if (m.trim() === "Done") stream ? stream.done() : pending.push("Done");
      return;
    }
    // A Float32Array over a copy: frames are not 4-byte aligned in the receive buffer.
    const samples = new Float32Array(new Uint8Array(m).buffer, 0, m.length >> 2);
    ear(samples); // when the user spoke, for a spoken answer to a payment question (consent/alone.js)
    const loud = level(samples) > ONSET_LEVEL;
    if (loud) onHeard(true); // speech: the live gate opens its connection now, a TLS handshake before the take ends (agent/live-gate.js)
    if (!onset && loud) { onset = Date.now(); log(`voice: speech began on ${id || "?"} ${onset - opened} ms into the take`); }
    stream ? stream.feed(samples) : pending.push(samples);
  });
  const own = url.searchParams.get("phrases") ?? "";
  url.searchParams.set("phrases", phrasesWithNames(own)); // Mars Voice: app and site names too (names.js)
  const hotwords = localPhrases(own); // on-device models: the user's words and the built-in names (names.js)
  const fallbackId = id === MARS_VOICE ? pickFallback(voice, url.searchParams.get("fallback"), log) : null;
  const cloud = fallbackId ? (cb) => openWithFallback({ account, params: url.searchParams, hotwords, voice, fallbackId, onResult: cb, log })
    : (cb) => openMarsVoice(account, url.searchParams, cb, log);
  // The HTTP backend (fork 2027-01-01): model=http sends the whole take to the resident STT front (sttUrl
  // from the config) instead of the local sherpa-onnx worker; batch mode, one final result on "Done".
  const open = id === "http" && sttUrl
    ? (cb) => Promise.resolve(openHttpStt({ url: sttUrl, onResult: cb }))
    : fallbackId && url.searchParams.get("prefer") === "local"
    ? (cb) => openLocalFirst({ voice, fallbackId, hotwords, onResult: cb, openCloud: cloud, log })
    : id === MARS_VOICE ? cloud : (cb) => voice.open(id, cb, { hotwords });
  open((r) => {
    if (r.type === "error") { ws.send(JSON.stringify({ error: r.message })); ws.close(); return; }
    if (r.type === "notice") { ws.send(JSON.stringify({ notice: r.message, model: r.model, reason: r.reason })); return; }
    if (r.text && r.text !== "…") onHeard(); // words heard: the live gate opens its connection (agent/live-gate.js)
    if (!worded && r.text && r.text !== "…") { worded = true; log(`voice: first words on ${id || "?"} ${onset ? Date.now() - onset : "?"} ms after speech began`); }
    if (r.is_final && r.alt) noteHearing(r.text, r.alt); // the intent rewrite reads both hearings (alt-hearing.js)
    ws.send(JSON.stringify({ text: r.text, segment: r.segment, is_final: r.is_final, is_eof: r.is_eof, ...(r.endpoint && { endpoint: true }), ...(r.alt && { alt: r.alt }) }));
    if (r.is_eof) ws.close();
  }).then((s) => {
    if (closed) { s.close(); return; }
    stream = s;
    for (const p of pending.splice(0)) p === "Done" ? s.done() : s.feed(p);
  }, (e) => {
    log(`voice: stream on ${id} refused: ${e.message}`);
    ws.send(JSON.stringify({ error: e.message }));
    ws.close();
  });
  return true;
}
