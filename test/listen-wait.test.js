// Realtime audio that waits for speech (src/agent/listen-wait.js, WS /agent/audio?wait=1): a quiet room never opens
// a Live session, speech opens one with the audio just before it, 30 s without speech closes it, and a take the
// user started (no ?wait, or push-to-talk) opens its session at once as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { connectWebSocket } from "../src/voice/ws.js";
import { audioUpgrade } from "../src/agent/audio.js";
import { SpeechWait, IDLE_MS } from "../src/agent/listen-wait.js";
import { SpeechGate, newFloor } from "../src/voice/gate.js";
import { Listener } from "../src/agent/listener.js";

const until = async (ok, ms = 8000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 5)); } };
const loud = () => { const b = Buffer.alloc(1280); for (let i = 0; i < 640; i++) b.writeInt16LE(i % 2 ? 8000 : -8000, i * 2); return b; };
const quiet = () => Buffer.alloc(1280); // 40 ms of silence

function fakeRuns() {
  return {
    rt: { cfg: { providers: [{ name: "gemini-live", realtime: "gemini-live", model: "m", apiKey: "k" }], agent: {} } },
    seq: 0, active: null, subscribe: () => () => {},
  };
}

function fakeLive() {
  const live = { opened: 0, audio: [], closed: 0, opts: null };
  live.open = async (o) => { live.opened++; live.opts = o; return { audio: (p) => live.audio.push(p), audioEnd() {}, note() {}, toolResponse() {}, close: () => live.closed++ }; };
  return live;
}

test("a quiet room opens no session; speech opens one with the pre-roll; a quiet spell closes it", async () => {
  const live = fakeLive();
  const listener = new Listener({ runs: fakeRuns(), open: live.open });
  await listener.prepare();
  let t = 0;
  const wait = new SpeechWait(listener, { gate: new SpeechGate(newFloor()), now: () => t });
  for (let i = 0; i < 250; i++) { t += 40; wait.audio(quiet(), quiet()); } // 10 s of silence
  assert.equal(live.opened, 0);
  for (let i = 0; i < 6; i++) { t += 40; wait.audio(loud(), loud()); }
  await until(() => listener.session);
  assert.equal(live.opened, 1);
  // 0.8 s of the silence before the speech, then the speech from the frame that opened the session.
  assert.ok(live.audio.length >= 20, `pre-roll and speech reached Live (${live.audio.length})`);
  for (let i = 0; i < Math.ceil(IDLE_MS / 40) + 60; i++) { t += 40; wait.audio(quiet(), quiet()); }
  assert.equal(live.closed, 1);
  assert.equal(listener.session, null);
  const sent = live.audio.length;
  for (let i = 0; i < 50; i++) { t += 40; wait.audio(quiet(), quiet()); }
  assert.equal(live.audio.length, sent, "nothing is sent while asleep");
  for (let i = 0; i < 6; i++) { t += 40; wait.audio(loud(), loud()); }
  await until(() => listener.session);
  assert.equal(live.opened, 2, "the next speech opens a new session");
  listener.close();
});

test("a session Live ends while waiting is opened again only by speech", async () => {
  const live = fakeLive();
  const listener = new Listener({ runs: fakeRuns(), open: live.open });
  await listener.prepare();
  listener.wake();
  await until(() => listener.session);
  live.opts.onClose("timeout");
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(live.opened, 1);
  assert.equal(listener.session, null);
  listener.close();
});

async function serve(t) {
  const live = fakeLive();
  const http = createServer();
  const sockets = [];
  http.on("upgrade", (req, socket) => { sockets.push(socket); audioUpgrade(req, socket, new URL(req.url, "http://x"), fakeRuns(), () => {}, { open: live.open }); });
  await new Promise((r) => http.listen(0, "127.0.0.1", r));
  t.after(() => { for (const s of sockets) s.destroy(); http.close(); });
  return { live, base: `ws://127.0.0.1:${http.address().port}/agent/audio` };
}

async function client(url, t) {
  const ws = await connectWebSocket(url);
  t.after(() => ws.close());
  const got = [];
  ws.on("message", (m) => got.push(JSON.parse(m)));
  return { ws, got };
}

test("?wait=1 is ready without a session and opens one on speech", async (t) => {
  const { live, base } = await serve(t);
  const c = await client(`${base}?wait=1`, t);
  await until(() => c.got.some((v) => v.type === "ready"));
  for (let i = 0; i < 25; i++) c.ws.sendBinary(quiet());
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(live.opened, 0);
  for (let i = 0; i < 6; i++) c.ws.sendBinary(loud());
  await until(() => live.opened === 1 && live.audio.length > 0);
});

test("without ?wait, and for push-to-talk, the session opens at once", async (t) => {
  const { live, base } = await serve(t);
  const a = await client(base, t);
  await until(() => a.got.some((v) => v.type === "ready"));
  assert.equal(live.opened, 1);
  const b = await client(`${base}?ptt=1&wait=1`, t);
  await until(() => b.got.some((v) => v.type === "ready"));
  assert.equal(live.opened, 2);
});
