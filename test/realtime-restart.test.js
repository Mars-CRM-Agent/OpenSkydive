// RealtimeBrain.turn when the Live server ends the session mid-turn: a restarting server (1012) or one that asks to
// try again (1013) gets one new session that carries the run so far, and the turn answers from it; any other close,
// or a second restart in the same turn, still fails the turn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { RealtimeBrain } from "../src/agent/realtime.js";
import { voiceOf } from "../src/agent/voiceout.js";

// One text or close frame from the server (unmasked).
function frame(op, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.from([0x80 | op, 126, n >> 8, n & 255]);
  return Buffer.concat([head, payload]);
}
const closeFrame = (code) => frame(8, Buffer.from([code >> 8, code & 255]));

// The client's masked frames in `buf`: returns [messages, rest].
function decode(buf) {
  const out = [];
  for (;;) {
    if (buf.length < 2) return [out, buf];
    let n = buf[1] & 127, at = 2;
    if (n === 126) { if (buf.length < 4) return [out, buf]; n = buf.readUInt16BE(2); at = 4; }
    else if (n === 127) { if (buf.length < 10) return [out, buf]; n = Number(buf.readBigUInt64BE(2)); at = 10; }
    if (buf.length < at + 4 + n) return [out, buf];
    const mask = buf.subarray(at, at + 4), body = Buffer.from(buf.subarray(at + 4, at + 4 + n));
    for (let i = 0; i < n; i++) body[i] ^= mask[i % 4];
    if ((buf[0] & 15) === 1) out.push(JSON.parse(body.toString("utf8")));
    buf = buf.subarray(at + 4 + n);
  }
}

// A Live server; `onTurn(session, msg, send, close)` answers each clientContent of session 1, 2, ...
async function liveServer(t, onTurn) {
  const srv = createServer().listen(0, "127.0.0.1");
  const socks = new Set();
  await new Promise((ok) => srv.once("listening", ok));
  const sessions = [];
  srv.on("upgrade", (req, sock) => {
    socks.add(sock);
    const n = sessions.push([]);
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const send = (v) => sock.write(frame(1, Buffer.from(JSON.stringify(v))));
    const close = (code) => { sock.write(closeFrame(code)); setTimeout(() => sock.destroy(), 20); };
    let rest = Buffer.alloc(0);
    sock.on("data", (d) => {
      const [msgs, left] = decode(Buffer.concat([rest, d]));
      rest = left;
      for (const m of msgs) {
        sessions[n - 1].push(m);
        if (m.setup) send({ setupComplete: {} });
        if (m.clientContent) onTurn(n, m, send, close);
      }
    });
    sock.on("error", () => {});
  });
  t.after(() => { for (const s of socks) s.destroy(); srv.close(); });
  return { url: `ws://127.0.0.1:${srv.address().port}/live`, sessions };
}

const say = (text) => ({ serverContent: { outputTranscription: { text }, turnComplete: true } });
const brain = (url) => new RealtimeBrain({ name: "rt", realtime: "mars-live", model: "Mars-Live 1.0", baseUrl: url, apiKey: "osd_test", video: false, idleMs: 2000 });
const messages = [{ role: "system", content: "sys" }, { role: "user", content: "open Calculator" }, { role: "assistant", content: "", tool_calls: [] }, { role: "tool", tool_call_id: "c1", content: "Calculator is open" }];

test("Live streams a plain answer and preserves a health disclaimer supplied by the server", async (t) => {
  const cases = new Map([
    ["What is 7 × 8?", ["The result is ", "56."]],
    ["What does a fever mean?", ["A fever can have several causes. ", "This is general information, not a diagnosis."]],
  ]);
  const srv = await liveServer(t, (_n, m, send) => {
    const question = m.clientContent.turns[0].parts[0].text;
    for (const text of cases.get(question)) send({ serverContent: { outputTranscription: { text } } });
    send({ serverContent: { turnComplete: true } });
  });
  for (const [question, chunks] of cases) {
    const b = brain(srv.url);
    t.after(() => b.close());
    const shown = [], spoken = [];
    b.onVoice = (event) => spoken.push(voiceOf(event).text);
    const r = await b.turn({
      messages: [{ role: "system", content: "Answer the question." }, { role: "user", content: question }],
      tools: [],
      onText: (delta) => shown.push(delta),
    });
    assert.equal(r.text, chunks.join(""));
    assert.equal(shown.join(""), r.text);
    assert.equal(spoken.join(""), r.text);
  }
});

for (const code of [1012, 1013]) {
  test(`a ${code} close mid-turn reopens the session once and the turn answers from it`, async (t) => {
    const srv = await liveServer(t, (n, m, send, close) => (n === 1 ? close(code) : send(say("Done."))));
    const b = brain(srv.url);
    t.after(() => b.close());
    const texts = [];
    const r = await b.turn({ messages, tools: [], onText: (d) => texts.push(d) });
    assert.equal(r.text, "Done.");
    assert.equal(srv.sessions.length, 2, "one new session");
    const sent = srv.sessions[1].find((m) => m.clientContent).clientContent.turns[0].parts.map((p) => p.text).join(" | ");
    assert.match(sent, /open Calculator/, "the new session gets the task");
    assert.match(sent, /Tool result: Calculator is open/, "and the tool results so far");
  });
}

test("a session that says nothing to a tool result is left for a new one", async (t) => {
  const srv = await liveServer(t, (n, m, send) => { if (n === 2) send(say("It is drawn.")); });
  const b = brain(srv.url);
  t.after(() => b.close());
  b.replyMs = 60;
  await b.connect(messages.slice(0, 2), []);
  b.sent = 3;
  const t0 = Date.now(), r = await b.turn({ messages, tools: [] });
  assert.equal(r.text, "It is drawn.");
  assert.ok(Date.now() - t0 < 1500, "before the nudge");
  assert.equal(srv.sessions.length, 2);
  assert.ok(srv.sessions[0].some((m) => m.toolResponse), "the first one had the tool result");
  assert.match(JSON.stringify(srv.sessions[1]), /Tool result: Calculator is open/);
});

test("a second restart in the same turn fails the turn", async (t) => {
  const srv = await liveServer(t, (n, m, send, close) => close(1012));
  const b = brain(srv.url);
    t.after(() => b.close());
  await assert.rejects(b.turn({ messages, tools: [] }), /rt: session closed \(1012/);
  assert.equal(srv.sessions.length, 2);
});

test("any other close mid-turn fails the turn without a new session", async (t) => {
  const srv = await liveServer(t, (n, m, send, close) => close(1011));
  const b = brain(srv.url);
    t.after(() => b.close());
  await assert.rejects(b.turn({ messages, tools: [] }), /rt: session closed \(1011/);
  assert.equal(srv.sessions.length, 1);
});
