// RealtimeBrain.turn against a scripted Live socket: text of an interrupted generation is dropped, and a
// silent session gets one nudge, then fails the turn instead of hanging until the server closes it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RealtimeBrain, NUDGE, VIDEO_NOTE } from "../src/agent/realtime.js";

// A brain with an open fake socket; `script(msg, brain)` answers each message the brain sends.
function live(script, idleMs = 40) {
  const b = new RealtimeBrain({ name: "rt", model: "m", video: false, idleMs });
  b.out = [];
  b.ws = { readyState: 1, send: (m) => { const v = JSON.parse(m); b.out.push(v); setImmediate(() => script(v, b)); }, close() {} };
  return b;
}
const say = (b, text, done = true) => b.handlers?.({ serverContent: { outputTranscription: { text }, ...(done && { turnComplete: true }) } });
const turn = (b) => b.turn({ messages: [{ role: "user", content: "go" }], tools: [] });

test("text said before an interruption is not part of the answer", async () => {
  const b = live((v, b) => {
    say(b, "I have alre", false);
    b.handlers?.({ serverContent: { interrupted: true } });
    b.handlers?.({ serverContent: { turnComplete: true } });
    say(b, "Done.");
  });
  const r = await turn(b);
  assert.equal(r.text, "Done.");
});

test("a silent session gets one nudge, and its answer ends the turn", async () => {
  const b = live((v, b) => { if (v.clientContent?.turns[0].parts[0].text === NUDGE) say(b, "Continuing."); });
  const r = await turn(b);
  assert.equal(r.text, "Continuing.");
  assert.equal(b.out.filter((m) => m.clientContent?.turns[0].parts[0].text === NUDGE).length, 1);
});

test("a session that stays silent after the nudge fails the turn", async () => {
  const b = live(() => {});
  await assert.rejects(turn(b), /rt: no answer for/);
});

test("without a global WebSocket (Node 20) the turn says Live needs Node 22", async () => {
  const saved = globalThis.WebSocket;
  globalThis.WebSocket = undefined;
  try {
    const b = new RealtimeBrain({ name: "rt", model: "m", video: false });
    await assert.rejects(b.turn({ messages: [{ role: "user", content: "go" }], tools: [] }), /rt: live video needs Node 22 or later/);
  } finally { globalThis.WebSocket = saved; }
});

// A WebSocket server that records the upgrade's Authorization header, then closes with `code` and `reason`.
async function refusingServer(code, reason) {
  const { createServer } = await import("node:http");
  const { createHash } = await import("node:crypto");
  const seen = {};
  const srv = createServer().listen(0, "127.0.0.1");
  await new Promise((ok) => srv.once("listening", ok));
  srv.on("upgrade", (req, sock) => {
    seen.authorization = req.headers.authorization;
    seen.url = req.url;
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const payload = Buffer.concat([Buffer.from([code >> 8, code & 255]), Buffer.from(reason)]);
    sock.write(Buffer.concat([Buffer.from([0x88, payload.length]), payload]));
    setTimeout(() => sock.destroy(), 50);
  });
  return { url: `ws://127.0.0.1:${srv.address().port}/api/openskydive/v1/live`, seen, close: () => srv.close() };
}

test("Mars-Live sends the device token as a bearer header and a 4402 close reads as no_plan", async () => {
  const srv = await refusingServer(4402, "This month's credits are used up.");
  const b = new RealtimeBrain({ name: "openskydive-cloud-live", realtime: "mars-live", model: "Mars-Live 1.0", baseUrl: srv.url, apiKey: "osd_test", video: false });
  await assert.rejects(turn(b), (e) => e.code === "no_plan" && e.message === "This month's credits are used up.");
  assert.equal(srv.seen.authorization, "Bearer osd_test");
  assert.equal(srv.seen.url, "/api/openskydive/v1/live", "no token in the URL");
  srv.close();
});

test("the video note says a frame's minutes:seconds stamp is not part of the request", () => {
  // Without it "打开计算器" typed the stamp (29971049:10) into Calculator and divided it.
  assert.match(VIDEO_NOTE, /timestamp, not part of the request/);
  assert.match(VIDEO_NOTE, /never type, calculate or say it/);
});
