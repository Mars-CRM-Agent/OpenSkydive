// HTTP and WebSocket routes for T2 meeting two-track transcription.
// Completely isolated from /agent, /agent/audio, and RunManager: meeting audio NEVER enters the agent.
import { acceptWebSocket } from "../voice/ws.js";
import { MARS_VOICE, openMarsVoice } from "../voice/mars.js";
import { level } from "../voice/gate.js";

const ONSET_LEVEL = 0.01;
const VALID_TRACKS = new Set(["me", "remote"]);

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function json(res, code, value) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

export async function meetingRoute(req, res, url, meetings) {
  try {
    if (url.pathname === "/meeting/config") {
      if (req.method === "GET") return json(res, 200, meetings.getConfig());
      if (req.method === "POST") return json(res, 200, meetings.updateConfig(await readJson(req)));
      return json(res, 405, { error: "method not allowed" });
    }
    if (url.pathname === "/meeting/sessions") {
      if (req.method === "GET") return json(res, 200, { sessions: meetings.list() });
      if (req.method === "POST") {
        if (!meetings.config.enabled) return json(res, 403, { error: "meeting mode is disabled" });
        return json(res, 201, meetings.start(await readJson(req)));
      }
      return json(res, 405, { error: "method not allowed" });
    }
    const m = /^\/meeting\/sessions\/([^/]+)(?:\/(transcript|stop|recover|gap|events))?$/.exec(url.pathname);
    if (!m) return json(res, 404, { error: "not found" });
    const [, id, action] = m;
    if (!action && req.method === "GET") return json(res, 200, meetings.get(id));
    if (action === "events" && req.method === "GET") { meetings.subscribe(id, res); return; }
    if (req.method !== "POST") return json(res, 405, { error: "method not allowed" });
    const b = await readJson(req);
    if (action === "transcript") return json(res, 200, { entry: meetings.appendTranscript(id, b) });
    if (action === "stop") return json(res, 200, meetings.stop(id));
    if (action === "recover") return json(res, 200, meetings.recover(id));
    if (action === "gap") return json(res, 200, { frames: meetings.fillGap(id, b.track, Number(b.gapMs) || 0) });
    return json(res, 404, { error: "not found" });
  } catch (e) {
    const code = /not found/i.test(e.message) ? 404 : 400;
    return json(res, code, { error: e.message });
  }
}

/**
 * WebSocket upgrade handler for /meeting/stream?session=<id>&track=me|remote&model=mars|<localId>.
 * Uses MarsRelay + SpeechGate VAD (via openMarsVoice) so silent spans open 0 bursts and cost 0 credits.
 * Never calls onHeard / runs.warmGate / listener / agent.
 */
export function meetingUpgrade(req, socket, url, meetings, voice, log = () => {}, account = null, { openStream } = {}) {
  if (url.pathname !== "/meeting/stream") return false;
  if (req.headers.origin) { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return true; }
  const sessionId = url.searchParams.get("session") ?? "";
  const track = url.searchParams.get("track") ?? "";
  if (!sessionId || !VALID_TRACKS.has(track)) {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return true;
  }
  try { meetings.require(sessionId); } catch {
    socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
    return true;
  }
  const ws = acceptWebSocket(req, socket);
  if (!ws) return true;

  const model = url.searchParams.get("model") || MARS_VOICE;
  const record = url.searchParams.get("record") === "1";
  let stream = null, closed = false, onsetAt = 0;
  const pending = [];

  ws.on("close", () => { closed = true; stream?.close(); });
  ws.on("message", (m) => {
    if (typeof m === "string") {
      if (m.trim() === "Done") stream ? stream.done() : pending.push("Done");
      return;
    }
    const samples = new Float32Array(new Uint8Array(m).buffer, 0, m.length >> 2);
    if (record) meetings.recordFloat32(sessionId, track, samples);
    if (!onsetAt && level(samples) > ONSET_LEVEL) onsetAt = Date.now();
    stream ? stream.feed(samples) : pending.push(samples);
  });

  const open = openStream
    ? (cb) => openStream({ sessionId, track, model, params: url.searchParams, onResult: cb })
    : model === MARS_VOICE
      ? (cb) => openMarsVoice(account, url.searchParams, cb, log)
      : (cb) => voice.open(model, cb, {});

  open((r) => {
    if (r.type === "error") {
      ws.send(JSON.stringify({ track, error: r.message }));
      ws.close();
      return;
    }
    if (r.text && r.text !== "…") {
      const latencyMs = onsetAt ? Date.now() - onsetAt : null;
      meetings.appendTranscript(sessionId, {
        track,
        text: r.text,
        isFinal: Boolean(r.is_final),
        segment: r.segment ?? 0,
        endpoint: Boolean(r.endpoint),
        latencyMs,
      });
    }
    ws.send(JSON.stringify({
      track,
      text: r.text ?? "",
      segment: r.segment ?? 0,
      is_final: Boolean(r.is_final),
      is_eof: Boolean(r.is_eof),
      ...(r.endpoint && { endpoint: true }),
    }));
    if (r.is_eof) ws.close();
  }).then((s) => {
    if (closed) { s.close(); return; }
    stream = s;
    for (const p of pending.splice(0)) p === "Done" ? s.done() : s.feed(p);
  }, (e) => {
    log(`meeting: stream ${sessionId}/${track} refused: ${e.message}`);
    ws.send(JSON.stringify({ track, error: e.message }));
    ws.close();
  });
  return true;
}
