// A stand-in for the agent in front of a real OpenSkydive service, for the echo bench (run.js): the app talks to this
// port, which passes everything to the service (voice recognition, the intent check, the account) except what would
// act on the computer. Runs, steers and early actions are written to the log and answered with a run that ends at
// once; nothing is executed, so a word the room microphone hears (a person in the studio, the computer's own voice)
// can never do anything. The computer's voice is put into the app's GET /events stream from here (POST /__echo/say),
// in the shape the service uses (src/agent/voiceout.js), and every intent check is logged with its verdict.
// --mic <file.pcm> also writes what the app's recognizer received (mic-tap.js).
//   node bench/voice-echo/proxy.js --port 18961 --upstream http://127.0.0.1:18960 --log <file.jsonl> [--mic <file.pcm>]
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { appendFileSync, readFileSync } from "node:fs";
import { MicTap } from "./mic-tap.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const port = Number(arg("port", 18961));
const up = new URL(arg("upstream", "http://127.0.0.1:18960"));
const logFile = arg("log");
const tap = arg("mic") ? new MicTap(arg("mic")) : null;
const ECHO_MS = 10_000; // as src/agent/voicecmd.js: the service's own lines count this long after their audio ends
const clients = new Set();
const lines = []; // [{text, end}]: what this stand-in said, as the service keeps it (voiceout.js lately)
const events = [];
let runs = 0, gens = 0;

function log(ev) {
  const e = { at: Date.now(), ...ev };
  events.push(e);
  if (logFile) appendFileSync(logFile, JSON.stringify(e) + "\n");
}

function send(ev) { const line = `data: ${JSON.stringify(ev)}\n\n`; for (const c of clients) c.write(line); }

const readBody = (req) => new Promise((ok) => { const parts = []; req.on("data", (d) => parts.push(d)); req.on("end", () => ok(Buffer.concat(parts))); });
const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

function forward(req, res, body) {
  const out = request({ host: up.hostname, port: up.port, path: req.url, method: req.method, headers: { ...req.headers, host: up.host } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  out.on("error", (e) => { if (!res.headersSent) json(res, 502, { error: e.message }); else res.end(); });
  out.end(body);
}

/** PCM16 mono samples of a WAV file and its rate (a plain 44-byte header or a chunked one). */
function readWav(file) {
  const b = readFileSync(file);
  let off = 12, rate = 24000;
  while (off < b.length - 8) {
    const id = b.toString("ascii", off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === "fmt ") rate = b.readUInt32LE(off + 12);
    if (id === "data") return { pcm: b.subarray(off + 8, off + 8 + size), rate };
    off += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk in ${file}`);
}

/** The computer says `text` with the audio of `wav`: its words, then its audio in 200 ms chunks, as a live planner does. */
function say({ text, wav }) {
  const { pcm, rate } = readWav(wav);
  const gen = ++gens, run_id = null;
  send({ type: "voice", run_id, gen, text });
  const step = Math.round(rate * 0.2) * 2;
  for (let i = 0; i < pcm.length; i += step) send({ type: "voice", run_id, gen, audio: pcm.subarray(i, i + step).toString("base64"), rate });
  const ms = Math.round((pcm.length / 2 / rate) * 1000);
  lines.push({ text, end: Date.now() + ms });
  while (lines.length > 6) lines.shift();
  log({ kind: "say", gen, text, ms });
  return { gen, ms };
}

function fakeRun(path, body) {
  const run_id = `echo-${++runs}`;
  log({ kind: "submit", path, run_id, text: body.instruction ?? body.text ?? "" });
  setTimeout(() => {
    send({ type: "status", run_id, state: "planning", t: Date.now() });
    send({ type: "final", run_id, ok: true, text: "", turns: 0, tool_calls: 0, ms: 0, t: Date.now() });
    send({ type: "status", run_id, state: "done", t: Date.now() });
  }, 200);
  return { run_id, thread_id: "echo" };
}

async function intent(req, res, raw) {
  const body = JSON.parse(raw.toString() || "{}");
  const now = Date.now();
  const own = lines.filter((l) => now - l.end < ECHO_MS).map((l) => l.text);
  const spoken = [...(Array.isArray(body.spoken) ? body.spoken : []), ...own];
  const sent = { ...body, ...(spoken.length && { spoken }) };
  const t0 = Date.now();
  const r = await fetch(new URL("/agent/intent", up), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sent) });
  const verdict = await r.json().catch(() => ({}));
  log({ kind: "intent", text: body.text, spoken, quiet_ms: body.voice_quiet_ms ?? null, ptt: !!body.ptt, verdict, ms: Date.now() - t0 });
  json(res, r.status, verdict);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://h");
  const raw = req.method === "POST" ? await readBody(req) : undefined;
  try {
    if (url.pathname === "/__echo/say") return json(res, 200, say(JSON.parse(raw.toString())));
    if (url.pathname === "/__echo/mark") { log({ kind: "mark", ...JSON.parse(raw.toString()) }); return json(res, 200, {}); }
    if (url.pathname === "/__echo/mic") return json(res, 200, { streams: streams.size, ago: lastAudio ? Date.now() - lastAudio : null });
    if (url.pathname === "/__echo/log") return json(res, 200, events.filter((e) => e.at >= Number(url.searchParams.get("since") ?? 0)));
    if (url.pathname === "/agent" && req.method === "POST") return json(res, 200, fakeRun("/agent", JSON.parse(raw.toString())));
    if (url.pathname === "/agent/steer") return json(res, 200, fakeRun("/agent/steer", JSON.parse(raw.toString())));
    if (url.pathname === "/agent/stop") { log({ kind: "stop" }); return json(res, 200, { stopped: true }); }
    if (url.pathname === "/agent/task") return json(res, 409, { error: "echo bench: no tasks" });
    if (url.pathname === "/agent/early") return json(res, 200, { app: null }); // never opens an app early
    if (url.pathname === "/agent/intent") return await intent(req, res, raw);
    if (url.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(": openskydive echo bench\n\n");
      clients.add(res);
      const beat = setInterval(() => res.write(": ping\n\n"), 15000);
      req.on("close", () => { clients.delete(res); clearInterval(beat); });
      return;
    }
    return forward(req, res, raw);
  } catch (e) { return json(res, 400, { error: e.message }); }
});

// WebSockets (voice recognition streams) go straight to the service; the app's audio on them says the microphone
// is live (GET /__echo/mic: open streams and ms since the last audio the app sent).
const streams = new Set();
let lastAudio = 0;
server.on("upgrade", (req, socket, head) => {
  streams.add(socket);
  socket.on("close", () => streams.delete(socket));
  socket.on("data", () => { lastAudio = Date.now(); });
  if (tap) { const read = tap.reader(); read(head); socket.on("data", read); }
  const s = connect(Number(up.port), up.hostname, () => {
    s.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries({ ...req.headers, host: up.host }).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
    s.write(head);
    s.pipe(socket); socket.pipe(s);
  });
  s.on("error", () => socket.destroy());
  socket.on("error", () => s.destroy());
});

server.listen(port, "127.0.0.1", () => {
  if (tap) log({ kind: "mictap", t0: tap.t0, rate: 16000 });
  console.log(`echo proxy on ${port} -> ${up.href}`);
});
