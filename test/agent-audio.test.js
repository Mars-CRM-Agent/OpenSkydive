// WS /agent/audio (src/agent/audio.js) over a real upgrade on port 0, with a fake Live session for the listener:
// audio reaches the listener, moves to a running realtime planner's own session when speech starts, transcripts
// come back for display, "Done" ends the take, and closing the socket closes the Live session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connectWebSocket } from "../src/voice/ws.js";
import { audioUpgrade, rms } from "../src/agent/audio.js";
import { RealtimeBrain } from "../src/agent/realtime.js";

// Generous: the suite runs in parallel on a busy host. Every test closes its sockets in t.after, pass or fail.
const until = async (ok, ms = 8000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 5)); } };
const loud = () => { const b = Buffer.alloc(1280); for (let i = 0; i < 640; i++) b.writeInt16LE(i % 2 ? 8000 : -8000, i * 2); return b; };
const quiet = () => Buffer.alloc(1280);

function fakeRuns() {
  return {
    rt: { cfg: { providers: [{ name: "gemini-live", realtime: "gemini-live", model: "m", apiKey: "k" }], agent: {} } },
    seq: 0, active: null, calls: [],
    subscribe: () => () => {},
    provider() { throw new Error("none"); },
    start(text) { this.calls.push(["start", text]); this.active = { id: "r1", instruction: text, said: [text] }; return this.active; },
  };
}

async function serve(runs, t) {
  const live = { audio: [], ends: 0, closed: 0, opts: null };
  const open = async (o) => { live.opts = o; return { audio: (p) => live.audio.push(p), audioEnd: () => live.ends++, note() {}, toolResponse() {}, close: () => live.closed++ }; };
  const http = createServer();
  const sockets = [];
  const close = http.close.bind(http);
  http.close = () => { for (const s of sockets) s.destroy(); close(); };
  http.on("upgrade", (req, socket) => {
    sockets.push(socket);
    if (!audioUpgrade(req, socket, new URL(req.url, "http://x"), runs, () => {}, { open })) socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
  });
  await new Promise((r) => http.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${http.address().port}/agent/audio`;
  t.after(() => http.close());
  return { http, live, url };
}

async function client(url, t) {
  const ws = await connectWebSocket(url);
  t.after(() => ws.close());
  const got = [];
  ws.on("message", (m) => got.push(JSON.parse(m)));
  let closed = false;
  ws.on("close", () => { closed = true; });
  return { ws, got, closed: () => closed };
}

test("audio goes to the listener, its tool calls start runs, and its transcription comes back for display", async (t) => {
  const runs = fakeRuns();
  const { http, live, url } = await serve(runs, t);
  const c = await client(url, t);
  await until(() => c.got.some((v) => v.type === "ready"));
  c.ws.send(JSON.stringify({ type: "context", context: { app: "com.apple.Notes" } }));
  c.ws.sendBinary(loud());
  c.ws.sendBinary(quiet());
  await until(() => live.audio.length === 2);
  assert.ok(rms(live.audio[0]) > 1000 && rms(live.audio[1]) === 0);
  live.opts.onMessage({ serverContent: { inputTranscription: { text: "打 开 计 算 器" } } });
  live.opts.onMessage({ voiceActivity: { type: "ACTIVITY_END" }, serverContent: {} });
  live.opts.onMessage({ toolCall: { functionCalls: [{ id: "c1", name: "start_task", args: { instruction: "打开计算器" } }] } });
  await until(() => c.got.some((v) => v.type === "started"));
  assert.deepEqual(runs.calls, [["start", "打开计算器"]]);
  assert.deepEqual(c.got.filter((v) => v.type === "transcript"), [{ type: "transcript", text: "打开计算器", final: false }, { type: "transcript", text: "打开计算器", final: true }]);
  assert.deepEqual(c.got.find((v) => v.type === "dispatch"), { type: "dispatch", action: "start", text: "打开计算器" });
  c.ws.close();
  await until(() => live.closed === 1);
});

test("while a realtime planner runs, speech goes into its own session and what it heard joins the run", async (t) => {
  const runs = fakeRuns();
  const { http, live, url } = await serve(runs, t);
  const brain = new RealtimeBrain({ name: "rt", model: "m", video: false });
  const sent = [];
  brain.ws = { readyState: 1, send: (m) => sent.push(JSON.parse(m)), close() {} };
  const log = [];
  let aborted = null;
  const run = { id: "rt1", brain, said: ["click blue"], thread: { push: (m, meta) => log.push([m.content, meta.kind]) }, ctl: { abort: (e) => { aborted = e.message; } } };
  runs.active = run;
  const c = await client(url, t);
  await until(() => c.got.some((v) => v.type === "ready"));
  c.ws.sendBinary(loud());
  await until(() => sent.length === 1);
  assert.equal(sent[0].realtimeInput.audio.data, loud().toString("base64"));
  assert.equal(live.audio.length, 0, "the listener does not hear it too");
  assert.equal(live.ends, 1, "the listener's last utterance is closed when the planner takes over");
  // The route notice crosses the socket after the audio reached the planner: wait for it (Windows CI saw it late).
  await until(() => c.got.some((v) => v.type === "route"));
  assert.deepEqual(c.got.find((v) => v.type === "route"), { type: "route", route: "brain" });
  brain.receive({ toolCallCancellation: { ids: ["x"] } });
  assert.equal(aborted, "heard");
  brain.receive({ serverContent: { inputTranscription: { text: "use the red one" } } });
  brain.receive({ toolCall: { functionCalls: [{ id: "y", name: "click", args: {} }] } });
  assert.deepEqual(run.said, ["click blue", "use the red one"]);
  assert.deepEqual(log, [["use the red one", "voice"]]);
  // The run ends: its session closes, and the next words go to the listener without waiting for a pause.
  brain.ws = null;
  c.ws.sendBinary(loud());
  await until(() => live.audio.length === 1);
  c.ws.send("Done");
  await until(() => c.got.some((v) => v.type === "end") && c.closed()); // unsaid speech gets the 2.5 s end wait
  assert.equal(brain.onLive, null);
});

test("after Done the socket waits for the listener to act on the last words, not just for their transcript", async (t) => {
  const runs = fakeRuns();
  const { live, url } = await serve(runs, t);
  const c = await client(url, t);
  await until(() => c.got.some((v) => v.type === "ready"));
  c.ws.sendBinary(loud());
  c.ws.send("Done");
  await until(() => live.ends === 1);
  live.opts.onMessage({ serverContent: { inputTranscription: { text: "open Notes" }, turnComplete: true } });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(c.closed(), false);
  live.opts.onMessage({ toolCall: { functionCalls: [{ id: "c1", name: "start_task", args: { instruction: "open Notes" } }] } });
  await until(() => c.closed());
  assert.deepEqual(runs.calls, [["start", "open Notes"]]);
  assert.deepEqual(c.got.filter((v) => v.type !== "transcript").map((v) => v.type), ["ready", "dispatch", "started", "end"]);
});

test("a take with no speech ends at once on Done, and browsers are refused", async (t) => {
  const { http, url } = await serve(fakeRuns(), t);
  const c = await client(url, t);
  await until(() => c.got.some((v) => v.type === "ready"));
  c.ws.send("Done");
  await until(() => c.closed());
  assert.equal(c.got.at(-1).type, "end");
  await assert.rejects(connectWebSocket(url, { headers: { origin: "https://example.com" } }), (e) => e.status === 403);
});

test("without a Live key the socket says why and closes", async (t) => {
  const runs = fakeRuns();
  runs.rt.cfg.providers = [{ name: "nokey-live", realtime: "gemini-live", model: "m" }];
  const { http, url } = await serve(runs, t);
  const c = await client(url, t);
  await until(() => c.closed());
  assert.match(c.got[0].error, /Gemini Live key/);
});
