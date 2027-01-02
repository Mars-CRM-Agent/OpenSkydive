// The HTTP STT backend (fork 2027-01-01): Float32 -> PCM16 conversion, the batch POST on done(), the
// error shapes, and the model=http branch of the /voice/stream WS route against a stub front.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { float32ToPcm16, openHttpStt } from "../src/voice/http-stt.js";
import { voiceUpgrade } from "../src/voice/routes.js";
import { VoiceModels } from "../src/voice/models.js";

test("float32ToPcm16 converts, clamps and rounds to 16-bit little-endian", () => {
  const pcm = float32ToPcm16(new Float32Array([0, 1, -1, 0.5, -0.5, 2, -3, 0.0001]));
  assert.equal(pcm.length, 16);
  const got = [];
  for (let i = 0; i < 8; i++) got.push(pcm.readInt16LE(i * 2));
  assert.deepEqual(got, [0, 32767, -32768, 16384, -16384, 32767, -32768, 3]);
});

test("done() POSTs the buffered take as PCM16 LE and returns the front's text as one final result", async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url: String(url), init }); return { ok: true, status: 200, json: async () => ({ text: "打开计算器", is_final: true }) }; };
  const got = [];
  const st = openHttpStt({ url: "http://front/stt", onResult: (r) => got.push(r), fetch });
  st.feed(new Float32Array([0.1, -0.2]));
  st.feed(new Float32Array([0.3]));
  await st.done();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://front/stt");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["content-type"], "application/octet-stream");
  const body = calls[0].init.body;
  assert.ok(Buffer.isBuffer(body) && body.length === 6, "3 samples as PCM16 LE");
  assert.equal(body.readInt16LE(4), Math.round(0.3 * 32767));
  assert.deepEqual(got, [{ text: "打开计算器", segment: 0, is_final: true, is_eof: true }]);
  await st.done(); // a second done() does not post again
  assert.equal(calls.length, 1);
});

test("a failure comes as {type: error}; close() drops the take; no audio posts nothing", async () => {
  const got = [];
  const down = openHttpStt({ url: "http://front/stt", onResult: (r) => got.push(r), fetch: async () => { throw new Error("offline"); } });
  down.feed(new Float32Array([0.1]));
  await down.done();
  assert.equal(got[0].type, "error");
  assert.match(got[0].message, /offline/);
  const bad = openHttpStt({ url: "http://front/stt", onResult: (r) => got.push(r), fetch: async () => ({ ok: false, status: 500 }) });
  bad.feed(new Float32Array([0.1]));
  await bad.done();
  assert.equal(got[1].type, "error");
  assert.match(got[1].message, /http 500/);
  let posted = 0;
  const closed = openHttpStt({ url: "http://x", onResult: () => {}, fetch: async () => { posted++; } });
  closed.feed(new Float32Array([0.1]));
  closed.close();
  await closed.done();
  assert.equal(posted, 0, "a closed stream posts nothing");
  const empty = openHttpStt({ url: "http://x", onResult: (r) => got.push(r), fetch: async () => { posted++; } });
  await empty.done();
  assert.equal(posted, 0, "an empty take is not posted");
  assert.deepEqual(got.at(-1), { text: "", is_final: true, is_eof: true });
});

test("the WS route with model=http sends the whole take to the front and answers with its text", async (t) => {
  let posted = null;
  const front = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      posted = Buffer.concat(chunks);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ text: "привет", is_final: true }));
    });
  });
  await new Promise((r) => front.listen(0, "127.0.0.1", r));
  t.after(() => front.close());
  const sttUrl = `http://127.0.0.1:${front.address().port}/stt`;
  const http = createServer();
  // The local model must never be opened for model=http.
  http.on("upgrade", (req, socket) => voiceUpgrade(req, socket, new URL(req.url, "http://x"), { open: () => assert.fail("no local model") }, () => {}, null, () => {}, undefined, sttUrl));
  await new Promise((r) => http.listen(0, "127.0.0.1", r));
  t.after(() => http.close());
  const base = `127.0.0.1:${http.address().port}`;
  const results = await new Promise((resolve, reject) => {
    const got = [];
    const ws = new WebSocket(`ws://${base}/voice/stream?model=http`);
    ws.onopen = () => { ws.send(new Float32Array(1600).fill(0.25).buffer); ws.send("Done"); };
    ws.onmessage = (e) => got.push(JSON.parse(e.data));
    ws.onclose = () => resolve({ got });
    ws.onerror = reject;
  });
  assert.ok(posted && posted.length === 3200, "1600 samples as PCM16 LE");
  assert.equal(posted.readInt16LE(0), Math.round(0.25 * 32767));
  assert.deepEqual(results.got, [{ text: "привет", segment: 0, is_final: true, is_eof: true }]);
});

test("the HTTP model appears in the list when sttUrl is set (REQ-STT-003)", () => {
  const voice = new VoiceModels({ dir: "/tmp/test-voice", sttUrl: "http://front/stt" });
  const list = voice.list();
  const httpModel = list.models.find((m) => m.id === "http");
  assert.ok(httpModel, "HTTP model is in the list");
  assert.equal(httpModel.name, "HTTP STT (remote)");
  assert.equal(httpModel.installed, true);
  assert.equal(httpModel.size, 0);
  assert.equal(httpModel.badge, "Remote");
});

test("the HTTP model does not appear in the list when sttUrl is not set", () => {
  const voice = new VoiceModels({ dir: "/tmp/test-voice" });
  const list = voice.list();
  const httpModel = list.models.find((m) => m.id === "http");
  assert.equal(httpModel, undefined, "HTTP model is not in the list without sttUrl");
});

test("install() skips the HTTP model (no download needed)", () => {
  const voice = new VoiceModels({ dir: "/tmp/test-voice", sttUrl: "http://front/stt" });
  // install() should not throw and should not start a download job
  voice.install("http");
  const list = voice.list();
  const httpModel = list.models.find((m) => m.id === "http");
  assert.equal(httpModel.state, "idle", "no download job started");
  assert.equal(httpModel.progress, 0);
});

test("ready() throws for the HTTP model (it runs on a remote front, not a local worker)", async () => {
  const voice = new VoiceModels({ dir: "/tmp/test-voice", sttUrl: "http://front/stt" });
  await assert.rejects(
    () => voice.ready("http"),
    /runs on a remote HTTP front, not a local worker/,
  );
});