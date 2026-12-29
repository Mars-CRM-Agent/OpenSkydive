// Mars Voice (src/voice/mars.js): the relay from /voice/stream?model=mars to a fake account server over real
// loopback sockets, both ends of ws.js, the segment mapping and the refusals the apps show.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { acceptWebSocket, connectWebSocket } from "../src/voice/ws.js";
import { SegmentMapper, pcm16, marsVoiceWords, forgetRefusal } from "../src/voice/mars.js";
import { connect } from "node:net";
import { voiceUpgrade } from "../src/voice/routes.js";
import { phrasesWithNames } from "../src/voice/names.js";

const PATH = "/api/openskydive/v1/transcriptions/stream";

/** A fake account server: checks the token, records the query and audio, answers as Mars Voice does. */
async function marsServer() {
  const seen = { queries: [], bytes: 0, stops: 0 };
  const s = createServer((req, res) => res.writeHead(404).end());
  s.on("upgrade", (req, socket) => {
    const url = new URL(req.url, "http://x");
    const reply = (status, error) => socket.end(`HTTP/1.1 ${status} X\r\ncontent-type: application/json\r\n\r\n${JSON.stringify({ error, message: "server words" })}`);
    if (req.headers.authorization === "Bearer osd_noplan") return reply(402, "plan_required");
    if (req.headers.authorization !== "Bearer osd_good") return reply(401, "unauthorized");
    seen.queries.push(Object.fromEntries(url.searchParams));
    const ws = acceptWebSocket(req, socket);
    ws.on("close", () => { seen.closed = (seen.closed ?? 0) + 1; });
    ws.send(JSON.stringify({ type: "ready" }));
    ws.on("message", (m) => {
      if (typeof m !== "string") {
        seen.bytes += m.length;
        ws.send(JSON.stringify({ type: "text", final: "打开计算器。", interim: "计算" }));
        return;
      }
      seen.stops++;
      ws.send(JSON.stringify({ type: "text", final: "打开计算器。计算12+44。", interim: "" }));
      ws.send(JSON.stringify({ type: "done", text: "打开计算器。计算12+44。" }));
      ws.close();
    });
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${s.address().port}`, seen, close: () => { s.closeAllConnections(); s.close(); } };
}

/** The service's /voice/stream with a fake account. */
async function service(account) {
  const s = createServer();
  s.on("upgrade", (req, socket) => voiceUpgrade(req, socket, new URL(req.url, "http://x"), { open: () => assert.fail("no local model") }, () => {}, account));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { url: `ws://127.0.0.1:${s.address().port}/voice/stream`, close: () => { s.closeAllConnections(); s.close(); } };
}

const account = (base, token, voice = { path: PATH }) => ({ token, api: { base }, store: { load: () => ({ account: { voice } }) } });

/** 100 ms of audio: speech-like (a 180 Hz tone) or a quiet room. */
const chunk = (loud) => Buffer.from(Float32Array.from({ length: 1600 }, (_, i) => loud ? 0.25 * Math.sin(2 * Math.PI * 180 * i / 16000) : 0).buffer);

/**
 * One take: 0.5 s of silence, 0.5 s of speech, "Done", and every message back until the socket closes. "Done" goes
 * out once the first partial text is back, or the take was refused: after "Done" the relay sends only settled text
 * (mars-relay.js), so a "Done" on a timer could overtake the partial on a busy host.
 */
async function take(url) {
  const ws = await connectWebSocket(url);
  const got = [];
  const closed = new Promise((r) => ws.on("close", r));
  const partial = new Promise((r) => ws.on("message", (m) => { got.push(JSON.parse(m)); if (got.at(-1).is_final === false) r(); }));
  for (let i = 0; i < 10; i++) ws.sendBinary(chunk(i >= 5));
  await Promise.race([partial, closed]);
  ws.send("Done");
  await closed;
  return got;
}

test("a take reaches Mars Voice with the token, locale and vocabulary; settled text comes back as segments", async () => {
  const mars = await marsServer();
  const svc = await service(account(mars.base, "osd_good"));
  try {
    const got = await take(`${svc.url}?model=mars&locale=zh-CN&phrases=OpenSkydive,Device%20Hub`);
    assert.deepEqual(mars.seen.queries, [{ locale: "zh-CN", phrases: phrasesWithNames("OpenSkydive,Device Hub") }]); // the user's words first, then the built-in names (names.js)
    assert.equal(mars.seen.bytes, 32000, "the 0.5 s of speech with its pre-roll, as 16-bit PCM");
    assert.equal(mars.seen.stops, 1);
    const finals = got.filter((r) => r.is_final).map((r) => r.text);
    assert.deepEqual(finals, ["打开计算器。", "计算12+44。", ""]);
    assert.ok(got.some((r) => !r.is_final && r.text === "计算"));
    assert.equal(got.at(-1).is_eof, true);
  } finally { svc.close(); mars.close(); }
});

test("refusals become the apps' words, never the server's", async () => {
  const mars = await marsServer();
  try {
    for (const [acct, words] of [
      [account(mars.base, "osd_noplan"), marsVoiceWords("plan_required")],
      [account(mars.base, "osd_revoked"), marsVoiceWords("unauthorized")],
      [account(mars.base, null), marsVoiceWords("signed_out")],
      [account(mars.base, "osd_good", null), marsVoiceWords("plan_required")],
      [account("http://127.0.0.1:9", "osd_good"), marsVoiceWords("unreachable")],
    ]) {
      forgetRefusal();
      const svc = await service(acct);
      try { assert.deepEqual(await take(`${svc.url}?model=mars`), [{ error: words }]); } finally { svc.close(); }
    }
  } finally { mars.close(); }
});

test("a refusal is remembered: the next take fails at once, before any audio", async () => {
  const mars = await marsServer();
  forgetRefusal();
  const svc = await service(account(mars.base, "osd_noplan"));
  try {
    await take(`${svc.url}?model=mars`);
    const ws = await connectWebSocket(`${svc.url}?model=mars`);
    const got = await new Promise((r) => ws.on("message", (m) => r(JSON.parse(m))));
    assert.deepEqual(got, { error: marsVoiceWords("plan_required") });
  } finally { forgetRefusal(); svc.close(); mars.close(); }
});

test("a silent take never reaches Mars Voice, and an app that leaves without a close frame ends the dictation", async () => {
  const mars = await marsServer();
  forgetRefusal();
  const svc = await service(account(mars.base, "osd_good"));
  try {
    const quiet = await connectWebSocket(`${svc.url}?model=mars`);
    const got = [];
    const closed = new Promise((r) => quiet.on("close", r));
    quiet.on("message", (m) => got.push(JSON.parse(m)));
    for (let i = 0; i < 30; i++) quiet.sendBinary(chunk(false));
    quiet.send("Done");
    await closed;
    assert.deepEqual(got, [{ text: "", segment: 0, is_final: true, is_eof: true }]);
    assert.equal(mars.seen.queries.length, 0, "no dictation for silence");
    // Speech, then only FIN (as a dropped .NET ClientWebSocket leaves): the relay ends the server dictation.
    const port = new URL(svc.url).port;
    const raw = connect(port, "127.0.0.1");
    await new Promise((r) => raw.on("connect", r));
    raw.write(`GET /voice/stream?model=mars HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    await new Promise((r) => raw.once("data", r)); // 101 Switching Protocols
    const masked = (payload) => Buffer.concat([Buffer.from([0x82, 0x80 | 126, payload.length >> 8, payload.length & 255, 0, 0, 0, 0]), payload]);
    for (let i = 0; i < 10; i++) raw.write(masked(chunk(true)));
    for (let t = 0; t < 50 && !mars.seen.queries.length; t++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(mars.seen.queries.length, 1);
    raw.end();
    for (let t = 0; t < 50 && !mars.seen.closed; t++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(mars.seen.stops, 1, "the server dictation gets stop, which the server answers at once");
    assert.equal(mars.seen.closed, 1, "the server dictation is closed, not left open without audio");
  } finally { svc.close(); mars.close(); }
});

test("segments: only newly settled text is final; a rewrite of earlier words is not repeated", () => {
  const out = [];
  const m = new SegmentMapper((r) => out.push(r));
  m.message({ type: "text", final: "", interim: "hel" });
  m.message({ type: "text", final: "Hello.", interim: "" });
  m.message({ type: "text", final: "Hello. World", interim: "and" });
  m.message({ type: "text", final: "Hallo. World", interim: "" });
  m.message({ type: "done", text: "Hallo. World again" });
  assert.deepEqual(out.filter((r) => r.is_final).map((r) => [r.text, r.segment, r.is_eof]),
    [["Hello.", 0, false], ["World", 1, false], ["again", 2, true]]);
});

test("PCM: Float32 is clipped and scaled to 16-bit little-endian", () => {
  const b = pcm16(new Float32Array([0, 1, -1, 2, 0.5]));
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => b.readInt16LE(i * 2)), [0, 32767, -32768, 32767, 16384]);
});
